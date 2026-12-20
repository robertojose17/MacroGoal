import {MAX_REVIEWED_DAILY_RECIPES} from './reviewed-catalog-limits.mjs';
import {matchesRecipeExclusions} from './owner-daily-policy.mjs';
import {createReviewer} from './reviewed-nutrient-refs.mjs';
import {createDailyReviewedMaterializer} from './daily-reviewed-materializer.mjs';
const slots=['breakfast','lunch','dinner','snack'];
const macroKeys=['calories','protein','carbs','fat'];
const factors=[1,1.25,.75,1.5,.5,1.75,2];
const safeKeys=a=>Array.isArray(a)&&a.every(x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(x));
// Inputs are exclusively server-owned. The boundary adapter must evaluate every
// user restriction against trusted evidence and pass normalized exclusion keys.
export function selectReviewedDailyPlan({
  catalog, panelRegistry, preferenceRevision, currentPreferenceRevision, goal, policy,
}){
  if(currentPreferenceRevision!==preferenceRevision) throw Error('preferences_changed');
  const {requiredDietKeys,excludedFoodKeys,preferredProteinKeys,preferredStyleKeys=[]}=policy??{};
  if(![requiredDietKeys,excludedFoodKeys,preferredProteinKeys,preferredStyleKeys].every(safeKeys)||
    !Array.isArray(catalog)||catalog.length>MAX_REVIEWED_DAILY_RECIPES||!macroKeys.every(k=>Number.isFinite(goal?.[k])&&goal[k]>0)) {
    throw Error('verified_plan_unavailable');
  }
  const eligible = catalog.filter(r=>r?.reviewState==='verified'&&
    [r.dietKeys,r.componentKeys,r.proteinKeys].every(safeKeys)&&r.componentKeys.length&&
    requiredDietKeys.every(k=>r.dietKeys.includes(k))&&(!excludedFoodKeys.length||r.componentCoverageVerified===true)&&!matchesRecipeExclusions(r.componentKeys,excludedFoodKeys));
  const solve=createDailyReviewedMaterializer({reviewedPanelRegistry:panelRegistry,eligibleEditorialCatalog:eligible,preferenceRevision,preferredStyleKeys});
  const review=createReviewer(panelRegistry);
  const metrics=new Map();
  const withMacros=(r,multiplier)=>{
    const key=r.recipeId+':'+multiplier;
    let vector=metrics.get(key);
    if(!vector) {
      const current=review({ingredients:r.ingredients.map(x=>({...x,grams:x.grams*multiplier})),servings:1});
      vector=macroKeys.map(k=>current[k]);
      metrics.set(key,vector);
    }
    return {recipeId:r.recipeId,recipeRevision:r.recipeRevision,multiplier,vector,bonus:.3*proteinScore(r)+.04*styleScore(r)};
  };
  const proteinScore=r=>preferredProteinKeys.filter(k=>r.proteinKeys.includes(k)).length;
  const styleScore=r=>safeKeys(r.styleKeys)?preferredStyleKeys.filter(k=>r.styleKeys.includes(k)).length:0;
  const options=slots.map((slot,i)=>eligible.filter(r=>r.slots.includes(slot))
    .sort((a,b)=>proteinScore(b)-proteinScore(a)||styleScore(b)-styleScore(a)||a.recipeId.localeCompare(b.recipeId))
    .flatMap(r=>factors.filter(m=>r.publishedServingReferenceG*m<=(i===3?350:500) && (r.allowedMultipliers===undefined||r.allowedMultipliers.includes(m))).map(multiplier=>withMacros(r,multiplier))));
  if(options.some(x=>!x.length))throw Error("verified_plan_unavailable");
  // Optimistic per-macro ranges: ignoring the no-repeat constraint is deliberate;
  // it can admit extra branches but cannot prune an actually feasible meal set.
  const lower=new Array(slots.length+1),upper=new Array(slots.length+1),optimisticBonus=new Array(slots.length+1).fill(0);
  lower[slots.length]=upper[slots.length]=macroKeys.map(()=>0);
  for(let i=slots.length-1;i>=0;i--){
    lower[i]=macroKeys.map((_,j)=>lower[i+1][j]+Math.min(...options[i].map(x=>x.vector[j])));
    upper[i]=macroKeys.map((_,j)=>upper[i+1][j]+Math.max(...options[i].map(x=>x.vector[j])));
    optimisticBonus[i]=optimisticBonus[i+1]+Math.max(...options[i].map(x=>x.bonus));
  }
  const target=macroKeys.map(k=>goal[k]);
  const band=target.map((x,j)=>x*(j===0?.10:.15));
  const outside=(totals,i)=>totals.some((x,j)=>{
    const low=x+lower[i][j],high=x+upper[i][j],g=target[j];
    // Leave a rounding margin; the final materializer is authoritative.
    const slack=16*Number.EPSILON*Math.max(1,Math.abs(low),Math.abs(high),g);
    return low-g>band[j]+slack||g-high>band[j]+slack;
  });
  // Choose closer totals rather than the first barely acceptable combination.
  // Preferences act as a small bonus; no bonus can bypass a requirement or cap.
  const optimisticScore=(totals,i,bonus)=>totals.reduce((value,x,j)=>{
    const gap=Math.max(0,x+lower[i][j]-target[j],target[j]-x-upper[i][j]);
    return value+(gap/band[j])**2;
  },-bonus-optimisticBonus[i]);
  let attempts=0,nodes=0,best=null,bestScore=Infinity;
  const used=new Set(),choices=[];
  const visit=(i,totals,bonus)=>{
    if(++nodes>70000||attempts>=16000)return;
    if(outside(totals,i)||optimisticScore(totals,i,bonus)>bestScore+1e-12)return;
    if(i===slots.length){
      ++attempts;
      if(totals.some((n,j)=>Math.abs(n-target[j])>band[j]))return;
      const score=optimisticScore(totals,i,bonus);
      if(score<bestScore-1e-12){
        best=choices.slice(); bestScore=score;
      }
      return;
    }
    for(const choice of options[i]){
      if(nodes>=70000||attempts>=16000)break;
      if(used.has(choice.recipeId))continue;
      used.add(choice.recipeId);choices.push(choice);
      visit(i+1,totals.map((x,j)=>x+choice.vector[j]),bonus+choice.bonus);
      choices.pop();used.delete(choice.recipeId);
    }
  };
  visit(0,macroKeys.map(()=>0),0);
  if(!best)throw Error('verified_plan_unavailable');
  return solve({choices:best,currentPreferenceRevision,goal});
}
