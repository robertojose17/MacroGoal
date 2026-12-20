const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const matchesId=x=>typeof x==='string'&&uuid.test(x);
const calDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&
 Number.isFinite(Date.parse(x+'T12:00:00Z'))&&new Date(x+'T12:00:00Z').toISOString().slice(0,10)===x;
const only=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
export const reviewedCalendarRoutes = new Set(['reviewed_calendar_read','reviewed_calendar_assign','reviewed_calendar_remove','reviewed_calendar_read_assignment','reviewed_calendar_read_plan']);
const known=new Set(['assigned','occupied','stale','out_of_range','operation_conflict']);
export function localDayAt(now,timeZone) {
 if(typeof timeZone!=='string'||!timeZone.trim()||/^[+-]/.test(timeZone)||!Number.isFinite(+now))return null;
 try {
  const p=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const v=type=>p.find(x=>x.type===type)?.value;
  const day=[v('year'),v('month'),v('day')].join('-');
  return calDate(day)?day:null;
 }catch{return null;}
}

const windowStates=new Set(['available','assigned','occupied','removed','stale']);
const removeStates=new Set(['removed','unavailable','stale']);
const version=x=>Number.isSafeInteger(x)&&x>=0;
const baseKeys=['entrypoint','reviewed_daily_contract','preview_id','mode'];
const dateKeys=['date','operation_id','expected_version'];
const finiteZone=x=>typeof x==='string'&&x.length>0&&x.length<=128;
const validContext=x=>only(x,['today','timezone'])&&calDate(x.today)&&finiteZone(x.timezone);
const moveDay=(today,offset)=>{
  const d=new Date(today+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+offset); return d.toISOString().slice(0,10);
};
const lengthFor=(today,mode)=>mode==='onboarding'?7:15-(new Date(today+'T12:00:00Z').getUTCDay()||7);

export async function reviewedCalendarEdge({authOwner,body,serviceDb,verifiedPremium,enabled,now=new Date()}) {
 const err=(status,error)=>({status,body:{error}});
 if(!matchesId(authOwner))return err(401,'unauthorized');
 if(enabled!==true)return err(503,'reviewed_calendar_unavailable');
 const route=body?.entrypoint, read=route==='reviewed_calendar_read', remove=route==='reviewed_calendar_remove';
 if(route==='reviewed_calendar_read_plan'){
   if(!only(body,['entrypoint','reviewed_daily_contract','plan_id','date'])||
      body.reviewed_daily_contract!==1||!matchesId(body.plan_id)||!calDate(body.date))
     return err(400,'invalid_reviewed_calendar_request');
   try {
     if(await verifiedPremium()!==true)return err(403,'premium_required');
     const saved=await serviceDb.from('reviewed_daily_save_receipts_v1').select('preview_id')
       .eq('owner_id',authOwner).eq('plan_id',body.plan_id).maybeSingle();
     if(saved.error)return err(503,'reviewed_calendar_unavailable');
     if(!matchesId(saved.data?.preview_id))return err(409,'reviewed_plan_not_saved');
     const current=await reviewedCalendarEdge({authOwner,serviceDb,verifiedPremium:async()=>true,enabled,now,
       body:{entrypoint:'reviewed_calendar_read',reviewed_daily_contract:1,mode:'planning',preview_id:saved.data.preview_id}});
     if(current.status!==200)return current;
     if(!current.body.dates.some(row=>row.date===body.date&&['available','removed'].includes(row.state)))
       return err(409,'reviewed_calendar_context_changed');
     return {status:200,body:{...current.body,plan_id:body.plan_id,date:body.date}};
   }catch{return err(503,'reviewed_calendar_unavailable');}
 }
 if(route==='reviewed_calendar_read_assignment'){
   if(!only(body,['entrypoint','reviewed_daily_contract','plan_id','date'])||
      body.reviewed_daily_contract!==1||!matchesId(body.plan_id)||!calDate(body.date))
     return err(400,'invalid_reviewed_calendar_request');
   try {
     if(await verifiedPremium()!==true)return err(403,'premium_required');
     const [assignment,saved]=await Promise.all([
       serviceDb.from('day_plan_assignments').select('id').eq('user_id',authOwner)
         .eq('meal_plan_id',body.plan_id).eq('date',body.date).maybeSingle(),
       serviceDb.from('reviewed_daily_save_receipts_v1').select('preview_id').eq('owner_id',authOwner)
         .eq('plan_id',body.plan_id).maybeSingle(),
     ]);
     if(assignment.error||saved.error)return err(503,'reviewed_calendar_unavailable');
     if(!matchesId(assignment.data?.id)||!matchesId(saved.data?.preview_id))
       return err(409,'reviewed_plan_not_saved');
     const current=await reviewedCalendarEdge({authOwner,serviceDb,verifiedPremium:async()=>true,enabled,now,
       body:{entrypoint:'reviewed_calendar_read',reviewed_daily_contract:1,mode:'planning',preview_id:saved.data.preview_id}});
     if(current.status!==200)return current;
     if(!current.body.dates.some(row=>row.date===body.date&&row.state==='assigned'))
       return err(409,'reviewed_calendar_context_changed');
     return {status:200,body:{...current.body,plan_id:body.plan_id,date:body.date}};
   }catch{return err(503,'reviewed_calendar_unavailable');}
 }

 if(!reviewedCalendarRoutes.has(route)||body.reviewed_daily_contract!==1||!matchesId(body.preview_id)||
    !['onboarding','planning'].includes(body.mode))return err(400,'invalid_reviewed_calendar_request');
 if(read ? !only(body,baseKeys) :
    !validContext(body.calendar_context)||body.confirmed!==true||
    (remove ? (!only(body,[...baseKeys,'calendar_context','confirmed','date','expected_version'])||
        !calDate(body.date)||!version(body.expected_version)) :
      (!only(body,[...baseKeys,'calendar_context','confirmed','operations'])||
      !Array.isArray(body.operations)||body.operations.length<1||body.operations.length>7||
      body.operations.some(x=>!only(x,dateKeys)||!calDate(x.date)||!matchesId(x.operation_id)||!version(x.expected_version))||
      new Set(body.operations.map(x=>x.date)).size!==body.operations.length||
      new Set(body.operations.map(x=>x.operation_id.toLowerCase())).size!==body.operations.length)))
  return err(400,'invalid_reviewed_calendar_request');
 try {
   // The actual readV2Active contract returns a boolean, never a string or client entitlement flag.
   if(await verifiedPremium()!==true)return err(403,'premium_required');
   const [profile,receipt]=await Promise.all([
    serviceDb.from('users').select('timezone').eq('id',authOwner).maybeSingle(),
    serviceDb.from('reviewed_daily_save_receipts_v1').select('plan_id').eq('owner_id',authOwner)
      .eq('preview_id',body.preview_id).maybeSingle(),
   ]);
   if(profile.error||receipt.error)return err(503,'reviewed_calendar_unavailable');
   if(!matchesId(receipt.data?.plan_id))return err(409,'reviewed_plan_not_saved');
   const zone=profile.data?.timezone;
   const today=finiteZone(zone)?localDayAt(now,zone):null;
   if(!today)return err(409,'timezone_required');
   const calendar_context={today,timezone:zone};
   const data={reviewed_daily_contract:1,preview_id:body.preview_id,mode:body.mode,calendar_context};
   if(!read&&(body.calendar_context.today!==today||body.calendar_context.timezone!==zone))
     return err(409,'reviewed_calendar_context_changed');
   const count=lengthFor(today,body.mode);
   const last=moveDay(today,count-1);
   const owned={p_owner:authOwner,p_preview:body.preview_id};
   if(remove){
     if(body.date<today||body.date>last)return err(409,'reviewed_calendar_context_changed');
     const r=await serviceDb.rpc('remove_reviewed_calendar_date_v2',{
       ...owned,p_date:body.date,p_expected:body.expected_version
     });
     const v=r.data;
     if(r.error||v?.date!==body.date||!removeStates.has(v?.state)||
        (v.state!=='unavailable'&&!version(v.version)))
       return err(503,'reviewed_calendar_unavailable');
     return {status:200,body:{...data,result:{date:v.date,state:v.state,...(version(v.version)?{version:v.version}:{})}}};
   }
   if(read){
     const r=await serviceDb.rpc('read_reviewed_calendar_dates_v2',{...owned,p_today:today,p_mode:body.mode});
     if(r.error||!Array.isArray(r.data))return err(503,'reviewed_calendar_unavailable');
     if(r.data.length===0)return err(409,'reviewed_plan_not_saved');
     if(r.data.length!==count||r.data.some((x,i)=>x?.planned_date!==moveDay(today,i)||
       !version(x.version)||!windowStates.has(x.state)))return err(503,'reviewed_calendar_unavailable');
     return {status:200,body:{...data,dates:r.data.map(x=>({date:x.planned_date,version:x.version,state:x.state}))}};
   }
   const snap=await serviceDb.from('reviewed_daily_saved_items_v1').select('snapshot')
    .eq('owner_id',authOwner).eq('plan_id',receipt.data.plan_id).limit(5);
   if(snap.error)return err(503,'reviewed_calendar_unavailable');
   const slots=(snap.data??[]).map(x=>x.snapshot?.slot);
   if(slots.length!==4||!['breakfast','lunch','dinner','snack'].every(x=>slots.includes(x)))
    return err(409,'reviewed_plan_not_saved');
   const results=[];
   for(const op of body.operations){
     const requested={date:op.date,operation_id:op.operation_id};
     try {
       // SQL distinguishes a retry from a new intent and enforces the actual date window.
       const r=await serviceDb.rpc('assign_reviewed_calendar_date_v2',{
        ...owned,p_date:op.date,p_today:today,p_mode:body.mode,p_op:op.operation_id,p_expected:op.expected_version});
       const outcome=r.data;
       if(r.error||outcome?.date!==op.date||!known.has(outcome?.state)){
         results.push({...requested,state:'retry'});continue;
       }
       results.push({...requested,state:outcome.state,...(version(outcome.version)?{version:outcome.version}:{})});
     }catch{results.push({...requested,state:'retry'});}
   }
   return {status:200,body:{...data,results}};
 }catch { return err(503,'reviewed_calendar_unavailable'); }
}

