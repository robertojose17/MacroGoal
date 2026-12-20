#!/usr/bin/env node
// Read-only triage: an overlap in entries, USDA badge, or a correct arithmetic
// sum never qualifies a recipe for publication or a dietary claim.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {triageLibrary} from './qa-recipe-library-triage.mjs';

const normalized=x=>String(x??'').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
const validNum=x=>(typeof x==='number'||typeof x==='string'&&x.trim())&&Number.isFinite(Number(x))&&Number(x)>=0;
const sumGroup=(map,key,item)=>(map.get(key)??map.set(key,[]).get(key)).push(item);
const positiveInt=x=>Number.isSafeInteger(Number(x))&&Number(x)>0;
function keyUrl(value){
 try {
  const u=new URL(value);
  if (u.protocol!=='https:'||u.username||u.password) return null;
  const h=u.hostname.replace(/^www\./,''), p=u.pathname.replace(/\/+$|\/amp$/g,'');
  return p ? h+p : null;
 } catch { return null; }
}
// These never establish eligibility. Mark only explicit watchlist words so a
// reviewer can prioritize simple dishes and inspect embedded ingredients.
const classes={
 'animal-protein':/\b(?:chicken|turkey|beef|pork|bacon|veal|lamb|bison|duck|prosciutto|pancetta|salami|venison|gelatin)\b/i,
 'fish-or-shellfish':/\b(?:fish|salmon|tuna|cod|tilapia|shrimp|prawn|crab|lobster|Anchov(?:y|ies)|mussels|oysters|scallops|sardines|mahi[ -]mahi|trout|haddock)\b/i,
 dairy:/\b(?:milk|cheese|yogurt|yoghurt|whey|ghee|cream|butter)\b/i,
 egg:/\beggs?\b/i,
 'soy-review':/\b(?:soy|tofu|tempeh|edamame|miso|tamari|shoyu|soybean)\b/i,
 'wheat-gluten-review':/\b(?:wheat|rye|barley|seitan|panko|couscous|bulgur|breadcrumbs|pasta|flour|oats)\b/i,
 'nuts-review':/\b(?:almonds?|cashews?|walnuts?|pecans?|peanuts?|pistachios?|pine nuts?|hazelnuts?|macadamias?|brazil nuts?)\b/i,
 'sesame-review':/\b(?:sesame|tahini)\b/i,
 alcohol:/\b(?:wine|beer|brandy|vodka|bourbon|whiskey|rum|mirin|sake|liqueur|vanilla extract)\b/i,
};
const explicitNotGeneric={
 'animal-protein':/\b(?:plant[- ]based|vegan|vegetarian|mock|imitation|meatless)\b/i,
 'fish-or-shellfish':/\b(?:plant[- ]based|vegan|vegetarian|mock|imitation)\b/i,
 dairy:/\b(?:plant[- ]based|vegan|non[- ]dairy|milk alternative|dairy[- ]free|almond milk|soy milk|oat milk|coconut (?:milk|cream)|seed butter|nut butter|peanut butter|almond butter|cocoa butter|cream of tartar|butter beans?)\b/i,
 egg:/\b(?:plant[- ]based|vegan|egg[- ]free|egg alternative|egg replacer|egg noodles)\b/i,
};
const styleChecks={
 'air-fryer':/\bair[ -]?fry(?:er|ing)\b/i,
 'slow-cooker':/\b(?:slow cooker|crock[ -]?pot)\b/i,
 'instant-pot':/\binstant pot\b/i,
 'one-pan-meals':/\b(?:one[ -](?:pan|pot|skillet)|sheet[ -]pan)\b/i,
 'meal-prep':/\b(?:make[- ]ahead|meal[- ]prep|overnight)\b/i,
};

export function buildRecipeReconciliationQueue(rows){
 const old=new Map(triageLibrary(rows).map(row=>[row.id,row]));
 const sites=new Map(), exactInputs=new Map(), outcomes=[];
 for(const row of rows){
  const r=old.get(row.id), flags=new Set(r.flags), inputs=Array.isArray(row.inputs)?row.inputs:[];
  const sourceKey=keyUrl(row.source_url);
  const name=(input)=>normalized(input?.name);
  const names=inputs.map(name);
  const styleReview=[...new Set([...r.potentialStyles,...Object.entries(styleChecks).filter(([,re])=>re.test(row.title)).map(([k])=>k)])].sort();
  const watchlist=Object.entries(classes).filter(([k,re])=>names.some(n=>re.test(n)&&!explicitNotGeneric[k]?.test(n))).map(([k])=>k);
  const totalIsComparable=inputs.length>0&&positiveInt(row.servings)&&validNum(row.calories)&&inputs.every(i=>validNum(i.calories));
  const sum=totalIsComparable?inputs.reduce((n,i)=>n+Number(i.calories),0)/Number(row.servings):null;
  const diff=sum===null?null:Math.abs(sum-Number(row.calories));
  if(diff!==null&&diff>Math.max(25,.1*Number(row.calories)))flags.add('stored-calorie-vs-ingredient-sum-disagreement');
  if(sum===null)flags.add('legacy-calorie-sum-not-checkable');
  if(inputs.some(i=>/to taste|as needed|for (?:frying|garnish)|optional|drain|divided/i.test(String(i?.amount??''))))flags.add('yield-or-retained-amount-needs-source');
  if(row.prep_time_minutes!==null&&row.prep_time_minutes!==undefined&&Number(row.prep_time_minutes)<30)flags.add('prep-time-is-not-total-time');
  if(sourceKey&&/\/gallery\/|\/photos\/|\/meal\/|\/blog\//.test(sourceKey))flags.add('verify-exact-recipe-not-collection');
  const entry={id:row.id,title:row.title,sourceKey,styleReview,watchlist,status:'unverified',priority:null,flags:null,
   calorieReconciliation:diff===null?null:{legacyStoredPerServing:Number(row.calories),legacyIngredientSumPerBatchDividedByServings:Number(sum.toFixed(3)),absoluteDifference:Number(diff.toFixed(3)),
    basisWarning:'Legacy amounts may mix per-item and batch data. This is not a corrected count.'},
   sourceReviewGroupSize:null,identicalInputGroupSize:null};
  outcomes.push({entry,flags});
  if(sourceKey)sumGroup(sites,sourceKey,outcomes.at(-1));
  if(sourceKey&&positiveInt(row.servings)&&inputs.length&&inputs.every(i=>name(i)&&normalized(i.amount))){
    const canonical=JSON.stringify([sourceKey,Number(row.servings),inputs.map(i=>[name(i),normalized(i.amount)]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
    sumGroup(exactInputs,canonical,outcomes.at(-1));
  }
 }
 for(const group of sites.values())for(const {entry,flags} of group){
  entry.sourceReviewGroupSize=group.length;
  if(group.length>1)flags.add('shared-source-review-group');
 }
 for(const group of exactInputs.values())for(const {entry,flags} of group){
  entry.identicalInputGroupSize=group.length;
  if(group.length>1)flags.add('identical-legacy-measures-needs-duplicate-review');
 }
 for(const {entry,flags} of outcomes){
  entry.flags=[...flags].sort();
  entry.priority=flags.has('implausible-main-ingredient-calories')?'critical-calorie-check'
   :flags.has('stored-calorie-vs-ingredient-sum-disagreement')?'calorie-disagreement'
   :!entry.sourceKey||flags.has('verify-exact-recipe-not-collection')?'find-exact-publication'
   :'match-source-measures-and-usda';
 }
 const entries=outcomes.map(x=>x.entry).sort((a,b)=>a.id.localeCompare(b.id));
 const tally=values=>Object.fromEntries([...new Set(values)].sort().map(k=>[k,values.filter(v=>v===k).length]));
 return {recipeCount:entries.length,verifiedByThisAudit:0,priorityCounts:tally(entries.map(x=>x.priority)),flagCounts:tally(entries.flatMap(x=>x.flags)),
  draftStyleReviewCounts:tally(entries.flatMap(x=>x.styleReview)),sharedSourceFamilies:[...sites.values()].filter(g=>g.length>1).length,
  exactLegacyInputFamilies:[...exactInputs.values()].filter(g=>g.length>1).length,
  datasetPolicy:'No recipes activated. Compare source yields and ingredient grams/food state using exact USDA generic foods or exact brand label when specified. Potential classes and styles are not eligibility or source proof.',entries};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const files=process.argv.slice(2);
 if(!files.length)throw Error('Usage: node scripts/qa-recipe-reconciliation-queue.mjs pending-1.json [pending-2.json ...]');
 const input=files.flatMap(p=>JSON.parse(readFileSync(p,'utf8')));
 console.log(JSON.stringify(buildRecipeReconciliationQueue(input),null,2));
}
