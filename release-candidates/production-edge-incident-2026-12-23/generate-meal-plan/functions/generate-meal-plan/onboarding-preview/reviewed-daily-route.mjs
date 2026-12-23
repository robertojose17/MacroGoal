import {publicFull,publicPreview} from './public-reviewed-plan.mjs';
import { createReviewedDailyEntrypoints } from './reviewed-daily-entrypoints.mjs';
import { createDailyReservations,serviceDailyStore } from './daily-reservations.mjs';
import {reviewedStyleSelection} from './reviewed-style-eligibility.mjs';
import {readDailyPolicy as readLegacyDailyPolicy} from './owner-daily-policy.mjs';
import {matchesRecipeExclusions,readDailyPolicy} from './owner-daily-policy-v2.mjs';
// This is a generation-cache version, not a recipe nutrition or snapshot revision.
// Do not apply it to explicit resume/unlock by preview ID.
const styleScoringVersion=3;
// Differentiate fava tofu from soybean tofu for new generations only.
const exclusionMatcherVersion=3;
export function reviewedGenerationRegistry(rows,preferredStyleKeys){
  if(!preferredStyleKeys?.length)return rows.map(r=>[r.recipeId,r.recipeRevision]);
  const requested=new Set(preferredStyleKeys);
  const recipes=rows.map(r=>[
    r.recipeId,r.recipeRevision,
    [...new Set((r.styleKeys??[]).filter(key=>requested.has(key)))].sort(),
  ]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  return {styleScoringVersion:2,recipes};
}
// Only new reservation lookups use this key. A stored plan can still be resumed
// and unlocked by ID without a new search or a change to its locked meals.
export function strictReviewedGenerationRegistry(rows,policy){
  const style=reviewedStyleSelection(policy);
  const current=rows.filter(r=>r.reviewState==='verified'&&
    policy.requiredDietKeys.every(k=>r.dietKeys.includes(k))&&
    (!policy.excludedFoodKeys.length||(r.componentCoverageVerified===true&&
      !matchesRecipeExclusions(r.componentKeys,policy.excludedFoodKeys)))&&
    (!style||r.styleKeys?.includes(style)))
    .map(r=>[r.recipeId,r.recipeRevision,[...r.slots].sort(),r.allowedMultipliers??null])
    .sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  return {styleScoringVersion,style,eligible:current};
}
const allowed = new Set(['reviewed_daily_contract','reviewed_style_contract','entrypoint','expected_goal','language']);
export async function reviewedDailyRoute({body,owner,goal,reply,readProfile,recheckGoal,readCatalog,hasVerifiedEntitlement,serviceDb}) {
  const planning=body.entrypoint==='planning_create';
  const enforceReviewedStyle=body.reviewed_style_contract===1;
  const language=typeof body.language==='string'&&/^es(?:-|$)/i.test(body.language)?'es':'en';
  if(body.reviewed_daily_contract!==1 || !Object.hasOwn(body,'expected_goal') || (!planning && body.entrypoint!=='onboarding_preview') ||
     (Object.hasOwn(body,'reviewed_style_contract')&&!enforceReviewedStyle)||Object.keys(body).some(key=>!allowed.has(key))) return reply({error:'invalid_reviewed_daily_request'},400);
  const readOwnerContext=async()=>{
    await recheckGoal();
    const preferences=(enforceReviewedStyle?readDailyPolicy:readLegacyDailyPolicy)(await readProfile());
    const snapshot = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(preferences.preferenceRevision));
    const preferenceRevision = Array.from(new Uint8Array(snapshot),b=>b.toString(16).padStart(2,'0')).join('');
    return {owner, policy:preferences.policy, preferenceRevision,
      goal:{calories:goal.daily_calories, protein:goal.protein_g, carbs:goal.carbs_g, fat:goal.fats_g}};
  };
  // Empty certification is checked before reading any paid entitlement provider.
  // This route never invokes OpenRouter or the legacy ingredient planner.
  try {
    const catalog=await readCatalog(language);
    if(catalog?.reviewRegistryVersion!==1 || !Array.isArray(catalog.catalog) || !catalog.catalog.length)
      throw Error('verified_plan_unavailable');
    const makeAPI=read=>createReviewedDailyEntrypoints({
      readOwnerContext:read,
      readApprovedCatalog:async()=>catalog,
      enforceReviewedStyle,
      matchRecipeExclusions:enforceReviewedStyle?matchesRecipeExclusions:undefined,
    });
    const reservations=createDailyReservations({...serviceDailyStore(serviceDb),
      mayUnlock:hasVerifiedEntitlement,
      getContext:async()=>{
        const context=await readOwnerContext();
        return {contract:1,language,...(enforceReviewedStyle&&context.policy.excludedFoodKeys.length?{exclusionMatcherVersion}:{}),registry:enforceReviewedStyle?strictReviewedGenerationRegistry(catalog.catalog,context.policy):reviewedGenerationRegistry(catalog.catalog,context.policy.preferredStyleKeys),acceptedGoal:goal,...context};
      },
      generate:initial=>makeAPI(async()=>{
        const ctx=await readOwnerContext();
        if(ctx.preferenceRevision!==initial.preferenceRevision)throw Error('preferences_changed');
        return ctx;
      }).prepareReservedDailyForAuthenticatedOwner(owner),
    });
    const headers={reviewed_daily_contract:1,entrypoint:body.entrypoint,goal_snapshot:goal};
    if(planning){
      const result=await reservations.reserveFull(owner);
      return reply({...headers,...publicFull(result)});
    }
    return reply({...headers,preview:publicPreview(await reservations.reserve(owner))});
  } catch(e) {
    if(e?.code && typeof e.status==='number') throw e;
    if(e?.code==='reviewed_search_budget_exhausted')
      console.warn(JSON.stringify({event:'reviewed_daily_search_budget_exhausted',entrypoint:body.entrypoint}));
    const reasons={premium_required:403,preferences_changed:409,unsupported_saved_restriction:409,
      invalid_saved_food_preferences:409,preview_unavailable:503,verified_plan_unavailable:409,authentication_required:401};
    const code=Object.hasOwn(reasons,e?.message)?e.message:'verified_plan_unavailable';
    return reply({error:code},reasons[code]);
  }
}

