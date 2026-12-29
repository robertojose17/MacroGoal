import {enrollGoogleMonthlyOrder} from './google-order-ingress.ts';
import type {ServiceRpc} from './worker-service.ts';
// Called before the legacy insert, only inside the authenticated and fenced
// webhook. A failed enqueue must be retried by RevenueCat, not acknowledged.
export async function captureAuthenticatedGooglePaid(port:ServiceRpc,event:{id?:unknown;type?:unknown;product_id?:unknown;environment?:unknown},enabled:boolean){
 if(!enabled||typeof event.id!=='string'||!['INITIAL_PURCHASE','RENEWAL'].includes(String(event.type))||
    event.product_id!=='macrogoal_premium:01-monthly'||event.environment!=='PRODUCTION')return 'ignored';
 try{
  const r=await port.rpc('rewards_capture_google_paid_v2',{p_event:event});
  if(r.error||!['captured','duplicate','ignored'].includes(String(r.data)))return 'retry';
  return r.data as 'captured'|'duplicate'|'ignored';
 }catch{return 'retry';}
}
export async function processCapturedGooglePaid(
 port:ServiceRpc,eventId:string,credentials:{rcReadKey:string;playAccessToken:string;fetcher?:typeof fetch},now:number
){
 const claimed=await port.rpc('rewards_claim_google_paid_v1',{p_event_id:eventId});
 const c=claimed.data as {event?:any;owner?:string;lease?:string;timezone?:string}|null;
 if(claimed.error||!c?.event||c.event.id!==eventId||c.event.app_user_id!==c.owner||typeof c.lease!=='string'||typeof c.timezone!=='string')return null;
 const lease=c.lease;
 // Replace only the paid begin RPC entrypoint with the provenance/lease bound
 // server RPC; no client-provided event, token or owner can get here.
 const scoped:ServiceRpc={rpc:(name,args)=>{
   if(!['rewards_worker_begin_v1','rewards_worker_begin_opted_out_v1'].includes(name)||args.p_owner!==c.owner||args.p_proof!==eventId||args.p_kind!=='paid')throw Error('invalid scoped receipt');
   return port.rpc('rewards_begin_google_claimed_v1',{p_event_id:eventId,p_lease:lease,...args,p_renewal_opted_out:name==='rewards_worker_begin_opted_out_v1'});
 }};
 return enrollGoogleMonthlyOrder(scoped,{authenticatedWebhook:true,event:c.event},credentials,c.timezone,now);
}
