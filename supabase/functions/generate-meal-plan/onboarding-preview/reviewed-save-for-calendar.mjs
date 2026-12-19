import {hasSaveSnapshot} from './reviewed-save-evidence.mjs';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const keys=new Set(['entrypoint','reviewed_daily_contract','preview_id','confirmed']);
export async function saveReviewedBeforeCalendar({owner,body,serviceDb,verifiedPremium,enabled}){
 const fail=(status,error)=>({status,body:{error}});
 if(enabled!==true)return fail(503,'reviewed_save_not_available');
 if(typeof owner!=='string'||!uuid.test(owner))return fail(401,'authentication_required');
 if(!body||typeof body!=='object'||Object.keys(body).some(k=>!keys.has(k))||
   body.reviewed_daily_contract!==1||body.entrypoint!=='reviewed_daily_save_for_calendar'||body.confirmed!==true||
   typeof body.preview_id!=='string'||!uuid.test(body.preview_id))return fail(400,'invalid_reviewed_save');
 try{
  if(await verifiedPremium()!==true)return fail(403,'premium_required');
  const preview=body.preview_id;
  const receipt=await serviceDb.from('reviewed_daily_save_receipts_v1').select('name,anchor_date,plan_id')
    .eq('owner_id',owner).eq('preview_id',preview).maybeSingle();
  if(receipt.error)return fail(503,'reviewed_save_unavailable');
  const prior=receipt.data;
  let name='My daily plan',anchor;
  if(prior){
   if(prior.plan_id===null)return fail(409,'reviewed_plan_deleted');
   if(!uuid.test(prior.plan_id)||typeof prior.name!=='string')return fail(503,'reviewed_save_unavailable');
   name=prior.name;anchor=prior.anchor_date;
  }else{
   const r=await serviceDb.from('reviewed_daily_reservations_v1').select('created_at,plan')
     .eq('user_id',owner).eq('preview_id',preview).maybeSingle();
   if(r.error)return fail(503,'reviewed_save_unavailable');
   if(!r.data)return fail(404,'reviewed_reservation_not_found');
   if(!hasSaveSnapshot(r.data.plan))return fail(409,'reviewed_snapshot_not_save_ready');
   const title=r.data.plan.proTemplate?.name;
   if(typeof title==='string'&&title.trim()===title&&title.length>0&&title.length<=160)name=title;

   // Storage anchor only. Current timezone and dates are chosen by a separate request.
   // A retry after midnight uses the immutable reservation date, never today's device date.
   if(typeof r.data.created_at!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(r.data.created_at))return fail(503,'reviewed_save_unavailable');
   const created=new Date(r.data.created_at);
   if(!Number.isFinite(+created))return fail(503,'reviewed_save_unavailable');
   anchor=created.toISOString().slice(0,10);
  }
  if(typeof anchor!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(anchor))return fail(503,'reviewed_save_unavailable');
  const s=await serviceDb.rpc('save_reviewed_daily_reservation_v1',{p_owner:owner,p_preview:preview,p_name:name,p_anchor_date:anchor});
  if(s.error){
   if(['reviewed_plan_deleted','reviewed_save_conflict','reviewed_snapshot_not_save_ready'].includes(s.error.message))
     return fail(409,s.error.message);
   return fail(503,'reviewed_save_unavailable');
  }
  if(typeof s.data!=='string'||!uuid.test(s.data)||(prior&&s.data!==prior.plan_id))return fail(503,'reviewed_save_unavailable');
  return {status:200,body:{reviewed_daily_contract:1,preview_id:preview,plan_id:s.data,scheduled:false}};
 }catch{return fail(503,'reviewed_save_unavailable');}
}

