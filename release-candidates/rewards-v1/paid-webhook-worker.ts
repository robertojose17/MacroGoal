import {enrollGoogleMonthlyOrder} from './google-order-ingress';
import type {ServiceRpc} from './worker-service';
// Only called within the already authenticated v56 webhook, AFTER the erasure
// fence passes and the exact server-side insert returned its persisted row ID.
// Do not call this from a public endpoint or from the legacy unfenced branch.
export async function captureAuthenticatedGooglePaid(
  port:ServiceRpc,rowId:string,event:{id?:unknown;type?:unknown;product_id?:unknown;environment?:unknown},enabled:boolean
){
 if(!enabled||typeof event.id!=='string'||!['INITIAL_PURCHASE','RENEWAL'].includes(String(event.type))||
    event.product_id!=='macrogoal_premium:01-monthly'||event.environment!=='PRODUCTION')return false;
 try{
  const r=await port.rpc('rewards_capture_google_paid_v1',{p_row:rowId,p_event_id:event.id});
  return !r.error&&r.data===true;
 }catch{return false;}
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
   if(name!=='rewards_worker_begin_v1'||args.p_owner!==c.owner||args.p_proof!==eventId||args.p_kind!=='paid')throw Error('invalid scoped receipt');
   return port.rpc('rewards_begin_google_claimed_v1',{p_event_id:eventId,p_lease:lease,...args});
 }};
 return enrollGoogleMonthlyOrder(scoped,{authenticatedWebhook:true,event:c.event},credentials,c.timezone,now);
}
