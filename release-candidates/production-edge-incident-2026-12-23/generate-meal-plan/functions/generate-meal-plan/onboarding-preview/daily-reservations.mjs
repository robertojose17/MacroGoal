import {hasSaveSnapshot} from './reviewed-save-evidence.mjs';
/**** Immutable server-owned storage for a daily plan. No client plan fields enter this layer. */
export function createDailyReservations({readByContext,readById,insert,getContext,generate,mayUnlock,makeId=()=>crypto.randomUUID()}) {
 const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 const jsonHash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest(
   'SHA-256',new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,'0')).join('');
 const scrub=row=>{
   if(!hasSaveSnapshot(row?.plan))throw Error('preview_unavailable');
   return {previewId:row.preview_id,firstMeal:row.plan.meals[0],lockedCount:3,dayTotals:row.plan.totals};
 };
 const fetch=async(owner,previewId)=>{
   if(!uuid.test(owner)||typeof previewId!=='string'||!uuid.test(previewId))throw Error('preview_not_found');
   const row=await readById(owner,previewId);
   if(!row||row.user_id!==owner||row.preview_id!==previewId)throw Error('preview_not_found');
   return row;
 };
 const reserveRow=async(owner)=>{
     if(!uuid.test(owner))throw Error('authentication_required');
     const initial=await getContext();
     const context=await jsonHash(initial);
     let row=await readByContext(owner,context);
     if (!row) {
       const plan=await generate(initial);
       if(!hasSaveSnapshot(plan))throw Error('preview_unavailable');
       if(await jsonHash(await getContext())!==context)throw Error('preferences_changed');
       await insert({user_id:owner,preview_id:makeId(),context_hash:context,plan});
       // Read the database winner, never a locally generated loser after a racing reservation.
       row=await readByContext(owner,context);
     }
     if(await jsonHash(await getContext())!==context)throw Error('preferences_changed');
     if(row?.user_id!==owner||row?.context_hash!==context)throw Error('preview_unavailable');
     return row;
 };
 const full=row=>{
   scrub(row); // Require the same valid four-slot plan as the preview.
   return {previewId:row.preview_id,plan:row.plan,readyToSave:true};
 };
 return {
   async reserve(owner){return scrub(await reserveRow(owner));},
   async reserveFull(owner){
     if(!uuid.test(owner))throw Error('authentication_required');
     if(await mayUnlock()!==true)throw Error('premium_required');
     return full(await reserveRow(owner));
   },
   async resume(owner,previewId){return scrub(await fetch(owner,previewId));},
   async unlock(owner,previewId){
     const row=await fetch(owner,previewId);
     if(await mayUnlock()!==true)throw Error('premium_required');
     return full(row);
   }
 };
}

export function serviceDailyStore(db) {
 const table='reviewed_daily_reservations_v1';
 const load=async q=>{
   const {data,error}=await q.maybeSingle();
   if(error)throw Error('preview_unavailable');
   return data;
 };
 return {
   readByContext:(owner,context)=>load(db.from(table).select('user_id,preview_id,context_hash,plan')
     .eq('user_id',owner).eq('context_hash',context)),
   readById:(owner,id)=>load(db.from(table).select('user_id,preview_id,context_hash,plan')
     .eq('user_id',owner).eq('preview_id',id)),
   async insert(row){
     const {error}=await db.from(table).upsert(row,{onConflict:'user_id,context_hash',ignoreDuplicates:true});
     if(error)throw Error('preview_unavailable');
   }
 };
}

