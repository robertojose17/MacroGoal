import {minimumReviewedStyleRecipes,reviewedStyleSelection} from './reviewed-style-eligibility.mjs';
import {selectReviewedDailyPlan} from './daily-reviewed-selector.mjs';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const noFallback=()=>{throw Error('verified_plan_unavailable');};
// Adapter for authenticated servers. The feature flag, authenticated caller,
// private registry, preference normalization and purchase authority belong to
// the calling handler. Free preview is deliberately a different projection.
export function createReviewedDailyEntrypoints({
 readOwnerContext, readApprovedCatalog, readEntitlement, enforceReviewedStyle=false, matchRecipeExclusions,
}){
 const run=async(ownerFromSession,{requirePremium,previewOnly})=>{
  if(typeof ownerFromSession!=='string'||!uuid.test(ownerFromSession)) throw Error('authentication_required');
  if(requirePremium && (await readEntitlement(ownerFromSession))!=='active') throw Error('premium_required');
  const [ctx,data]=await Promise.all([readOwnerContext(ownerFromSession),readApprovedCatalog()]);
  if(!ctx||ctx.owner!==ownerFromSession||!data||data.reviewRegistryVersion!==1) return noFallback();
  const requiredStyleKey=enforceReviewedStyle?reviewedStyleSelection(ctx.policy):null;
  const policy=enforceReviewedStyle?{...ctx.policy,preferredStyleKeys:requiredStyleKey?[requiredStyleKey]:[]}:ctx.policy;
  const plan=selectReviewedDailyPlan({catalog:data.catalog,panelRegistry:data.panelRegistry,
    preferenceRevision:ctx.preferenceRevision,currentPreferenceRevision:ctx.preferenceRevision,goal:ctx.goal,policy,requiredStyleKey,minimumStyleRecipes:minimumReviewedStyleRecipes,matchRecipeExclusions});
  const current=await readOwnerContext(ownerFromSession);
  if(current?.owner!==ownerFromSession||current?.preferenceRevision!==ctx.preferenceRevision||
    ['calories','protein','carbs','fat'].some(k=>current.goal?.[k]!==ctx.goal?.[k])) throw Error('preferences_changed');
  return previewOnly?{firstMeal:plan.meals[0],lockedCount:3}:plan;
 };
 return {
   prepareReservedDailyForAuthenticatedOwner:owner=>run(owner,{requirePremium:false,previewOnly:false}),
   onboardingPreviewForAuthenticatedOwner:owner=>run(owner,{requirePremium:false,previewOnly:true}),
   planningCreateForAuthenticatedOwner:owner=>run(owner,{requirePremium:true,previewOnly:false}),
 };
}
