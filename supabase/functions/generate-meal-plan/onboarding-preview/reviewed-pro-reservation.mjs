import {createDailyReservations} from './daily-reservations.mjs';
import {hasSaveSnapshot} from './reviewed-save-evidence.mjs';
const slots=['breakfast','lunch','dinner','snack'];
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const key=(x)=>typeof x==='string'&&x.length>0&&x.length<=160;

/** The server authorizes and resolves the exact published variant. Client sends identifiers only. */
export async function reserveReviewedPro({authOwner,body,mayUnlock,readPublishedVariant,store,makeId}){
  if(typeof authOwner!=='string'||!uuid.test(authOwner))throw Error('authentication_required');
  if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).some(k=>!['entrypoint','template_id','day_number','reviewed_template_contract','protein_option_ids'].includes(k))||
    body.reviewed_template_contract!==1||typeof body.template_id!=='string'||!uuid.test(body.template_id)||
    !Number.isSafeInteger(body.day_number??1)||!((body.day_number??1)>=1&&(body.day_number??1)<=7))
    throw Error('invalid_template_request');
  const request=body.protein_option_ids??{};
  if(!request||typeof request!=='object'||Array.isArray(request)||Object.keys(request).some(s=>!slots.includes(s)))
    throw Error('invalid_protein_selection');
  const selected={};
  for(const slot of slots){
    if(!Object.hasOwn(request,slot))continue;
    const ids=request[slot];
    if(!Array.isArray(ids)||ids.length>2||new Set(ids).size!==ids.length||
      ids.some(id=>typeof id!=='string'||!uuid.test(id)))throw Error('invalid_protein_selection');
    if(ids.length)selected[slot]=[...ids];
  }
  if(await mayUnlock()!==true)throw Error('premium_required');
  let authoritativePlan;
  const getContext=async()=>{
    const candidate=await readPublishedVariant({owner:authOwner,templateId:body.template_id,dayNumber:body.day_number??1,selected});
    if(!candidate||candidate.isPublished!==true||candidate.approved!==true||candidate.templateId!==body.template_id||
      candidate.dayNumber!==(body.day_number??1)||!key(candidate.reviewRevision)||!key(candidate.preferencesRevision)||
      !key(candidate.goalsRevision)||!key(candidate.planName)||!key(candidate.nutritionEngineRevision)||
      slots.some(s=>JSON.stringify(candidate.selectedOptionIds?.[s]??[])!==JSON.stringify(selected[s]??[]))||
      !hasSaveSnapshot(candidate.plan))throw Error('reviewed_variant_unavailable');
    const proTemplate={id:body.template_id,name:candidate.planName,dayNumber:candidate.dayNumber,
      reviewRevision:candidate.reviewRevision,selectedOptionIds:selected};
    authoritativePlan={...structuredClone(candidate.plan),proTemplate};
    return {kind:'reviewed-pro-v1',templateId:proTemplate.id,dayNumber:proTemplate.dayNumber,selected,
      reviewRevision:proTemplate.reviewRevision,preferencesRevision:candidate.preferencesRevision,
      goalsRevision:candidate.goalsRevision,nutritionEngineRevision:candidate.nutritionEngineRevision,
      snapshot:candidate.plan, planName:proTemplate.name};
  };
  const svc=createDailyReservations({...store,mayUnlock,getContext,generate:()=>structuredClone(authoritativePlan),makeId});
  const receipt=await svc.reserveFull(authOwner);
  const {plan}=receipt;
  if(await mayUnlock()!==true)throw Error('premium_required');
  if(!receipt.readyToSave||plan.proTemplate?.id!==body.template_id||
      plan.proTemplate?.dayNumber!==(body.day_number??1))throw Error('reviewed_variant_unavailable');
  const meals=Object.fromEntries(slots.map(slot=>{
    const m=plan.meals.find(x=>x.slot===slot);
    return [slot,[{id:m.recipeId,food_name:m.displayName,recipe_revision:m.recipeRevision,
      image_url:m.imageUrl,...(m.imageIllustrative===true?{image_illustrative:true}:{}),multiplier:m.multiplier,grams:m.measuredServingG,
      calories:m.nutrition.calories,protein_g:m.nutrition.protein,carbs_g:m.nutrition.carbs,
      fats_g:m.nutrition.fat,fiber_g:m.nutrition.fiber,protein_role:null}]];
  }));
  return {id:body.template_id,name:plan.proTemplate.name,reviewed_template_contract:1,
    preview_id:receipt.previewId,ready_to_save:true,selected_protein_option_ids:selected,
    day:{day_number:plan.proTemplate.dayNumber,meals}};
}
