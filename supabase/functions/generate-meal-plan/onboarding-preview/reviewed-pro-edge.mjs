import {selectReviewedDailyPlan} from './daily-reviewed-selector.mjs';
import {createDailyReviewedMaterializer} from './daily-reviewed-materializer.mjs';
import {createReviewedEditorialRegistry} from './reviewed-pro-registry.mjs';
import {readApprovedDailyCatalog} from './approved-daily-registry.mjs';
import {matchesRecipeExclusions,readDailyPolicy} from './owner-daily-policy.mjs';
import {reserveReviewedPro} from './reviewed-pro-reservation.mjs';
import {serviceDailyStore} from './daily-reservations.mjs';

const engineRevision='reviewed-daily-v1';
const fail=(status,error)=>({status,body:{error}});
export async function reviewedProEdge({owner,body,db,readOwner,hasPremium,enabled,language='en'}){
 if(!enabled)return fail(503,'reviewed_pro_unavailable');
 const registry=createReviewedEditorialRegistry({rpc:(...args)=>db.rpc(...args),engineRevision});
 // One scope-verified entitlement observation per HTTP request; owner and planned
 // targets are separately re-read before reservation. No client-supplied values.
 let entitlement, displayGoals;
 const mayUnlock=()=>entitlement??=(async()=>await hasPremium()===true)();
 try{
  const result=await reserveReviewedPro({authOwner:owner,body,mayUnlock,store:serviceDailyStore(db),
   readPublishedVariant:async({templateId,dayNumber,selected})=>{
    const match=await registry({templateId,day:dayNumber,selection:selected});
    if(match.status!=='editorial_match')return null;
    const [{goalSnapshot,profile},catalog]=await Promise.all([readOwner(),readApprovedDailyCatalog(db,language)]);
    const {policy,preferenceRevision}=readDailyPolicy(profile);
    const {requiredDietKeys,excludedFoodKeys}=policy;
    const approved=catalog.catalog.filter(r=>requiredDietKeys.every(k=>r.dietKeys.includes(k))&&
      r.componentCoverageVerified&&!matchesRecipeExclusions(r.componentKeys,excludedFoodKeys));
    const goal={calories:goalSnapshot.daily_calories,protein:goalSnapshot.protein_g,carbs:goalSnapshot.carbs_g,fat:goalSnapshot.fats_g};
    displayGoals=goal;
    const leanPlan='a2000000-0000-0000-0000-000000000001';
    const exactOptions=match.choices.map((choice,index)=>{
      const r=approved.find(entry=>entry.recipeId===choice.recipeId && entry.recipeRevision===choice.recipeRevision);
      if(!r||!r.slots.includes(choice.slot))throw Error('reviewed_variant_unavailable');
      return {...r,slots:[choice.slot],...(templateId===leanPlan&&index===3?{allowedMultipliers:[choice.multiplier]}:{})};
    });
    let plan;
    try {
      plan=selectReviewedDailyPlan({panelRegistry:catalog.panelRegistry,catalog:exactOptions,
        preferenceRevision,currentPreferenceRevision:preferenceRevision,goal,policy});
    }catch(e){
      if(e?.message!=='verified_plan_unavailable')throw e;
      plan=createDailyReviewedMaterializer({reviewedPanelRegistry:catalog.panelRegistry,
        eligibleEditorialCatalog:exactOptions,preferenceRevision,requireGoalFit:false})({choices:match.choices,currentPreferenceRevision:preferenceRevision,goal});
    }
    return {isPublished:true,approved:true,templateId,dayNumber,reviewRevision:match.reviewRevision,planName:match.planName,
      nutritionEngineRevision:match.nutritionEngineRevision,preferencesRevision:await digest(preferenceRevision),
      goalsRevision:await digest(JSON.stringify(goalSnapshot)),selectedOptionIds:selected,plan};
   }});
  return {status:200,body:{...result,description:'',protein_options:[],protein_options_by_meal:{},
    user_calories_goal:displayGoals.calories,user_protein_goal:displayGoals.protein,
    user_carbs_goal:displayGoals.carbs,user_fats_goal:displayGoals.fat}};
 }catch(e){
  if(e?.message==='premium_required')return fail(403,'premium_required');
  if(e?.message==='authentication_required')return fail(401,'authentication_required');
  if(['invalid_template_request','invalid_protein_selection'].includes(e?.message))return fail(400,e.message);
  if(e?.message==='unsupported_saved_restriction')return fail(409,'unsupported_saved_restriction');
  return fail(409,'reviewed_variant_unavailable');
 }
}
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x))),b=>b.toString(16).padStart(2,'0')).join('');
