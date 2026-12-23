import {matchesRecipeExclusions,readDailyPolicy} from './owner-daily-policy-v2.mjs';
import {hasSaveSnapshot} from './reviewed-save-evidence.mjs';
import {selectReviewedDailyPlan} from './daily-reviewed-selector.mjs';

export const supportedReviewedStyles = Object.freeze(['easy-recipes','meal-prep','under-30-minutes']);
export const minimumReviewedStyleRecipes = 15;
const supported = new Set(supportedReviewedStyles);

// Retired and ambiguous legacy settings do not silently pick a new style.
export function reviewedStyleSelection(policy) {
  return policy.preferredStyleKeys?.length===1 && supported.has(policy.preferredStyleKeys[0])
    ? policy.preferredStyleKeys[0] : null;
}

const exactKeys=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
 Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
const draftFields=['dietary_restrictions','protein_preferences','disliked_foods'];
const goalFields=['calories','protein','carbs','fat'];
const validGoal=goal=>exactKeys(goal,goalFields)&&goalFields.every(k=>Number.isFinite(goal[k])&&goal[k]>0&&goal[k]<=10000);
const unavailable=error=>error?.message==='verified_plan_unavailable';

export async function reviewedStyleEligibility({body,readCatalog,reply}){
  if(!exactKeys(body,['entrypoint','language','draft_preferences','goal'])||
    !['en','es'].includes(body.language)||!exactKeys(body.draft_preferences,draftFields)||!validGoal(body.goal)){
    return reply({error:'invalid_reviewed_style_request'},400);
  }
  let policy;
  try {({policy}=readDailyPolicy(body.draft_preferences));}
  catch{return reply({error:'invalid_reviewed_style_preferences'},400);}
  const data=await readCatalog(body.language);
  if(data?.reviewRegistryVersion!==1||!Array.isArray(data.catalog))return reply({error:'verified_catalog_unavailable'},503);
  const available_styles=[];
  const inputs={catalog:data.catalog,panelRegistry:data.panelRegistry,goal:body.goal,policy,
    preferenceRevision:'style-probe',currentPreferenceRevision:'style-probe',firstMatch:true,
    minimumStyleRecipes:minimumReviewedStyleRecipes,matchRecipeExclusions:matchesRecipeExclusions};
  const prove=plan=>{if(!hasSaveSnapshot(plan))throw Error('verified_plan_unavailable');};
  let standard_plan_available=false;
  try{prove(selectReviewedDailyPlan(inputs));standard_plan_available=true;}
  catch(error){if(!unavailable(error))throw error;}
  for(const requiredStyleKey of supportedReviewedStyles){
    try{prove(selectReviewedDailyPlan({...inputs,requiredStyleKey}));available_styles.push(requiredStyleKey);}
    catch(error){if(!unavailable(error))throw error;}
  }
  return reply({available_styles,standard_plan_available});
}
