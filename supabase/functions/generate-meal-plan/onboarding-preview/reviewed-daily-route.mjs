import {publicFull,publicPreview} from './public-reviewed-plan.mjs';
import { createReviewedDailyEntrypoints } from './reviewed-daily-entrypoints.mjs';
import { createDailyReservations,serviceDailyStore } from './daily-reservations.mjs';
import { readDailyPolicy } from './owner-daily-policy.mjs';
const allowed = new Set(['reviewed_daily_contract','entrypoint','expected_goal','language']);
export async function reviewedDailyRoute({body,owner,goal,reply,readProfile,recheckGoal,readCatalog,hasVerifiedEntitlement,serviceDb}) {
  const planning=body.entrypoint==='planning_create';
  const language=typeof body.language==='string'&&/^es(?:-|$)/i.test(body.language)?'es':'en';
  if(body.reviewed_daily_contract!==1 || !Object.hasOwn(body,'expected_goal') || (!planning && body.entrypoint!=='onboarding_preview') ||
     Object.keys(body).some(key=>!allowed.has(key))) return reply({error:'invalid_reviewed_daily_request'},400);
  const readOwnerContext=async()=>{
    await recheckGoal();
    const preferences=readDailyPolicy(await readProfile());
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
    });
    const reservations=createDailyReservations({...serviceDailyStore(serviceDb),
      mayUnlock:hasVerifiedEntitlement,
      getContext:async()=>({contract:1,language,registry:catalog.catalog.map(r=>[r.recipeId,r.recipeRevision]),acceptedGoal:goal,...await readOwnerContext()}),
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
    const reasons={premium_required:403,preferences_changed:409,unsupported_saved_restriction:409,
      invalid_saved_food_preferences:409,preview_unavailable:503,verified_plan_unavailable:409,authentication_required:401};
    const code=Object.hasOwn(reasons,e?.message)?e.message:'verified_plan_unavailable';
    return reply({error:code},reasons[code]);
  }
}

