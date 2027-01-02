// Source-only service scheduler candidate. No route, cron or live activation.
// The caller must hold a private global lease, independently resolve the exact
// paid order/current owner, and recheck it immediately before a store mutation.
import {createHash} from 'node:crypto';
import {preflightGoogleAward,type AwardPreflightBinding,type AwardObservation} from './google-award-preflight.ts';
import {applyGoogleReward,tickRewards,type ServiceRpc} from './worker-service.ts';
import {runDueGooglePaid} from './google-paid-runner.ts';
import {createRewardsReadTransport,createBoundRewardsDeferralTransport} from './google-rewards-transport.ts';
import {GOOGLE_MONTHLY as plan} from './verified-catalog.ts';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hash=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
type Credentials={rcReadKey:string;readToken:()=>Promise<string|null>;fetcher?:typeof fetch};
type Coverage={opened:number;settled:number;dueDays:number;missingTargets:number;readyRemaining:number;enabled:boolean;busy:boolean};
type Result={state:'disabled'|'closed'|'checked'|'unavailable';tick:boolean;coverage:Coverage|null;paid:number;award:'none'|'pending'|'confirmed'|'ambiguous'|'free_started'|'validated';unknown:number};
const blank=(state:Result['state']):Result=>({state,tick:false,coverage:null,paid:0,award:'none',unknown:0});
function readCoverage(raw:unknown):Coverage|null{
 if(!raw||typeof raw!=='object')return null;
 const v=raw as Partial<Coverage>;
 const isCount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
 if(typeof v.enabled!=='boolean'||typeof v.busy!=='boolean'||!isCount(v.opened)||!isCount(v.settled)||
   !isCount(v.dueDays)||!isCount(v.missingTargets)||!isCount(v.readyRemaining)||v.opened>20||v.settled>20||
   v.dueDays!==v.opened+v.missingTargets+v.readyRemaining||
   ((!v.enabled||v.busy)&&(v.dueDays!==0||v.settled!==0)))return null;
 return {enabled:v.enabled,busy:v.busy,opened:v.opened,settled:v.settled,dueDays:v.dueDays,missingTargets:v.missingTargets,readyRemaining:v.readyRemaining};
}
async function data(port:ServiceRpc,fn:string,args:Record<string,unknown>){
 const response=await port.rpc(fn,args);if(response.error)throw Error('rpc_failed');return response.data;
}
export async function runAndroidFulfillment(port:ServiceRpc,enabled:boolean,allowApply:boolean,creds:Credentials,now=Date.now):Promise<Result>{
 if(enabled!==true)return blank('disabled');
 let lease:string|null=null;
 try{
  const l=await data(port,'rewards_android_fulfillment_acquire_v1',{});
  if(l===null)return blank('closed');
  if(typeof l!=='string'||!uuid.test(l))return blank('unavailable');
  lease=l;
  const result=blank('checked');
  // Bounded day snapshot/settlement. Schedule at <=1 min only after capacity
  // verification; the existing tick can open a day only in 23:55-00:00 local.
  if(allowApply===true){
   const coverage=readCoverage(await tickRewards(port,20));
   if(!coverage)return {...result,state:'unavailable'};
   result.coverage=coverage;
   result.tick=coverage.enabled&&!coverage.busy;
   if(coverage.busy)return {...result,state:'unavailable'};
   // Ready snapshot work has a five-minute deadline. Release the worker lease
   // promptly so the next scheduled tick can drain it before provider I/O.
   // Missing goals alone do not stop an unrelated already-earned award.
   if(coverage.readyRemaining>0)return result;
   const paid=await runDueGooglePaid(port,creds,now);
   result.paid=paid.registered;
  }
  const batch=await data(port,'rewards_due_google_award_preflight_v1',{p_limit:1}) as {state?:unknown;candidates?:unknown;unknown?:unknown};
  if(batch?.state!=='ready'||!Array.isArray(batch.candidates)||batch.candidates.length>1||typeof batch.unknown!=='number'||!Number.isSafeInteger(batch.unknown)||batch.unknown<0)return {...result,state:'unavailable'};
  result.unknown=batch.unknown;
  if(!batch.candidates.length)return result;
  result.award='pending';
  const raw=batch.candidates[0] as AwardPreflightBinding&{action?:unknown};
  if(!['apply','confirm','free'].includes(String(raw?.action)))return result;
  if((raw.action==='apply'&&raw.mode!=='earned')||(raw.action!=='apply'&&raw.mode!=='receipt'))return result;
  const token=await creds.readToken();if(!token)return result;
  const c={rcReadKey:creds.rcReadKey,playAccessToken:token,fetcher:createRewardsReadTransport(creds.rcReadKey,token,creds.fetcher)};
  let obs:AwardObservation|null=null;
  const outcome=await preflightGoogleAward(raw,c,now(),v=>{obs=v});
  if(!obs||outcome==='pending')return result;
  const verified=obs as AwardObservation,b=verified.binding;
  const guard=async(action:string)=>(await data(port,'rewards_android_fulfillment_guard_v1',{p_lease:lease,p_cycle:b.awardCycleId,p_target:b.targetCycleId,p_action:action}))===true;
  if(allowApply===true&&raw.action==='confirm'&&b.mode==='receipt'&&outcome==='verified_receipt'){
   if(await data(port,'rewards_worker_confirm_google_leased_v1',{p_lease:lease,p_cycle:b.awardCycleId,p_target:b.targetCycleId,p_expiry:b.newExpiry,p_ref_hash:b.proofHash})===true)result.award='confirmed';
   return result;
  }
  if(allowApply===true&&raw.action==='free'&&b.mode==='receipt'&&outcome==='verified_receipt'&&Date.parse(b.oldExpiry)<=now()){
   const cycle=await data(port,'rewards_worker_open_google_free_leased_v1',{p_lease:lease,p_cycle:b.awardCycleId,p_target:b.targetCycleId,p_ref_hash:b.proofHash});
   if(typeof cycle==='string'&&uuid.test(cycle))result.award='free_started';
   return result;
  }
  if(raw.action!=='apply'||b.mode!=='earned'||outcome!=='ready'||!await guard('reserve'))return result;
  const intent=verified.intent;
  // In explicit dry-run mode, never create a durable reservation or issue
  // validateOnly=false. The exact returned expiry must match the candidate.
  if(allowApply!==true){
   const {createGoogleDeferralTransport}=await import('./google-worker.ts');
   const {planGoogleDeferral,exactGoogleResponse}=await import('./billing.ts');
   const planned=planGoogleDeferral(intent,verified.live,now());
   if(planned.outcome==='ready'&&planned.validation){
    const response=await createGoogleDeferralTransport({packageName:plan.bundleOrPackage,token:verified.token,accessToken:token,fetcher:createBoundRewardsDeferralTransport({token:verified.token,orderId:b.orderId,accessToken:token,expected:planned.validation.deferralContext,expectedExpiry:intent.newExpiry,allowApply:false,request:creds.fetcher})})(planned.validation);
    if(exactGoogleResponse(intent,response))result.award='validated';
   }
   return result;
  }
  // Existing exact ETag+validateOnly+durable reserve/record/readback worker.
  // Rewire only mutating RPCs to the lease+erasure-fenced variants.
  const fenced:ServiceRpc={rpc:async(name,args)=>{
   if(name==='rewards_worker_reserve_google_v1'){
    // Recheck RC + exact Google/paid observation just before reservation.
    let refreshed:AwardObservation|null=null;
    if(await preflightGoogleAward(b,c,now(),v=>{refreshed=v})!=='ready'||!refreshed||(refreshed as AwardObservation).intent.expectedEtag!==intent.expectedEtag)return {data:'review',error:null};
    return port.rpc('rewards_worker_reserve_google_leased_v1',{...args,p_lease:lease});
   }
   if(name==='rewards_worker_confirm_google_v1'){
    const receipt:AwardPreflightBinding={...b,mode:'receipt',oldExpiry:intent.oldExpiry,newExpiry:intent.newExpiry,originalEtagHash:hash(intent.expectedEtag),orderHash:hash(b.orderId),proofHash:String(args.p_ref_hash)};
    if(await preflightGoogleAward(receipt,c,now())!=='verified_receipt')return {data:false,error:null};
    return port.rpc('rewards_worker_confirm_google_leased_v1',{...args,p_lease:lease,p_target:b.targetCycleId});
   }
   return port.rpc(name,args);
  }};
  const {planGoogleDeferral}=await import('./billing.ts');
  const planned=planGoogleDeferral(intent,verified.live,now());
  if(planned.outcome!=='ready'||!planned.validation)return result;
  const guardedFetch=createBoundRewardsDeferralTransport({token:verified.token,orderId:b.orderId,accessToken:token,
   expected:planned.validation.deferralContext,expectedExpiry:intent.newExpiry,allowApply:true,guardApply:()=>guard('apply'),request:creds.fetcher});
  const action=await applyGoogleReward(fenced,intent,b.targetCycleId,{packageName:plan.bundleOrPackage,token:verified.token,accessToken:token,fetcher:guardedFetch},now());
  result.award=action==='confirmed'?'confirmed':action==='ambiguous'?'ambiguous':'pending';
  return result;
 }catch{return blank('unavailable');}
 finally{if(lease)try{await data(port,'rewards_android_fulfillment_release_v1',{p_lease:lease});}catch{/* bounded expiry; no retry */}}
}
