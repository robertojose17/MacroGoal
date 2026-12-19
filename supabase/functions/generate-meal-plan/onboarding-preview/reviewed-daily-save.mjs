// Service-only transport. No client-supplied food, nutrition, ownership, or entitlement.
const allowed=new Set(['reviewed_daily_contract','entrypoint','preview_id','name','anchor_date']);
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
function validDate(value){
 if(typeof value!=='string'||!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value))return false;
 const parsed=new Date(value+'T00:00:00.000Z');
 return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}
export async function saveReviewedDaily({owner,body,reply,serviceDb,verifiedPremium,enabled}){
 if(enabled!==true)return reply({error:'reviewed_save_not_available'},409);
 if(typeof owner!=='string'||!uuid.test(owner))return reply({error:'authentication_required'},401);
 if(body?.reviewed_daily_contract!==1||body.entrypoint!=='reviewed_daily_save'||
    Object.keys(body).some(k=>!allowed.has(k))||typeof body.preview_id!=='string'||!uuid.test(body.preview_id)||
    !validDate(body.anchor_date)||typeof body.name!=='string'||body.name.trim().length<1||body.name.trim().length>200)
   return reply({error:'invalid_reviewed_save'},400);
 try{
   if(await verifiedPremium()!==true)return reply({error:'premium_required'},403);
   const r=await serviceDb.rpc('save_reviewed_daily_reservation_v1',{
     p_owner:owner,p_preview:body.preview_id,p_name:body.name.trim(),p_anchor_date:body.anchor_date
   });
   if(r?.error){
     const code=r.error.message;
     if(code==='reviewed_reservation_not_found')return reply({error:code},404);
     if(['reviewed_snapshot_not_save_ready','reviewed_save_conflict','reviewed_plan_deleted'].includes(code))
       return reply({error:code},409);
     return reply({error:'reviewed_save_unavailable'},503);
   }
   if(typeof r?.data!=='string'||!uuid.test(r.data))return reply({error:'reviewed_save_unavailable'},503);
   return reply({reviewed_daily_contract:1,previewId:body.preview_id,planId:r.data});
 }catch{return reply({error:'reviewed_save_unavailable'},503);}
}
