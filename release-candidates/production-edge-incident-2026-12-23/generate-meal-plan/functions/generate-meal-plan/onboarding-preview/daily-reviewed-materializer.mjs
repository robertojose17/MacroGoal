import {reviewedStyleKeys} from './reviewed-style-keys.mjs';
import {createSaveEvidence,hasSaveSnapshot} from './reviewed-save-evidence.mjs';
// No network, profile writes, purchase or substitutions. The server must supply the
// preference-filtered, editorially approved catalog and reviewed ingredient revisions.
// Nothing in the caller's preview choice can supply a food panel or its nutrition.
import {createReviewer} from './reviewed-nutrient-refs.mjs';
const slots = ['breakfast','lunch','dinner','snack'];
const macroKeys = ['calories','protein','carbs','fat'];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const https = value => { try { const u=new URL(value);return u.protocol==='https:' && !u.username && !u.password; } catch { return false; } };
const pos = value => typeof value==='number' && Number.isFinite(value) && value>0;
export function createDailyReviewedMaterializer({reviewedPanelRegistry,eligibleEditorialCatalog,preferenceRevision,requireGoalFit=true,preferredStyleKeys=[]}) {
  if(typeof preferenceRevision!=='string'||!preferenceRevision.trim()) throw Error('missing_preference_revision');
  const review = createReviewer(reviewedPanelRegistry);
  const attest = createSaveEvidence(reviewedPanelRegistry);
  const requestedStyles=new Set(reviewedStyleKeys(preferredStyleKeys));
  const recipes=new Map();
  for(const raw of eligibleEditorialCatalog){
    const r=structuredClone(raw);
    if(!uuid.test(r.recipeId)||recipes.has(r.recipeId)||typeof r.recipeRevision!=='string'||!r.recipeRevision.trim()||
      !https(r.imageUrl)||!Array.isArray(r.slots)||!r.slots.length||r.slots.some(s=>!slots.includes(s))||
      !pos(r.publishedServingReferenceG)||!Array.isArray(r.ingredients)||!r.ingredients.length) throw Error('invalid_reviewed_recipe');
    review({ingredients:r.ingredients,servings:1});
    recipes.set(r.recipeId,r);
  }
  return function materialize({choices,currentPreferenceRevision,goal}){
    if(currentPreferenceRevision!==preferenceRevision) throw Error('preferences_changed');
    if(!Array.isArray(choices)||choices.length!==4||!macroKeys.every(k=>pos(goal?.[k]))) throw Error('invalid_daily_plan');
    const seen=new Set(), meals = choices.map((choice,i)=>{
      const {recipeId,recipeRevision,multiplier} = choice??{},r=recipes.get(recipeId),slot=slots[i];
      if(!r||r.recipeRevision!==recipeRevision||seen.has(recipeId)||!r.slots.includes(slot)||
        !Number.isFinite(multiplier)||multiplier<0.5||multiplier>2||!Number.isInteger(multiplier*4)) throw Error('invalid_reviewed_choice');
      seen.add(recipeId);
      const publishedServingReferenceG=r.publishedServingReferenceG*multiplier;
      if(publishedServingReferenceG>(slot==='snack'?350:500)) throw Error('portion_reference_over_limit');
      const ingredients=r.ingredients.map(x=>({kind:x.kind,ref:x.ref,revision:x.revision,panelGrams:x.panelGrams,grams:x.grams*multiplier}));
      const nutrition=review({ingredients,servings:1});
      const saveEvidence=attest(r,ingredients,multiplier,nutrition);
      const matchedStyleKeys=reviewedStyleKeys(r.styleKeys).filter(key=>requestedStyles.has(key));
      return {slot,recipeId,recipeRevision,imageUrl:r.imageUrl,...(r.imageIllustrative===true?{imageIllustrative:true}:{}),multiplier,publishedServingReferenceG,
        ingredients,nutrition,...saveEvidence,...(matchedStyleKeys.length?{matchedStyleKeys}:{})};
    });
    const totals=Object.fromEntries(macroKeys.map(k=>[k,meals.reduce((n,m)=>n+m.nutrition[k],0)]));
    const fiber=meals.every(m=>m.nutrition.fiber!=null)?meals.reduce((n,m)=>n+m.nutrition.fiber,0):null;
    if(requireGoalFit && macroKeys.some(k=>Math.abs(totals[k]-goal[k])>goal[k]*(k==='calories'?0.10:0.15))) throw Error('daily_targets_not_matched');
    const plan={preferenceRevision,meals,totals:{...totals,fiber}};
    const candidate={...plan,saveSnapshotSchema:2};
    return hasSaveSnapshot(candidate)?candidate:plan;
  };
}
