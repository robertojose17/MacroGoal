import {processCapturedGooglePaid} from './paid-webhook-worker.ts';
import {createRewardsReadTransport} from './google-rewards-transport.ts';
import type {ServiceRpc} from './worker-service.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function runDueGooglePaid(port:ServiceRpc,creds:{rcReadKey:string;readToken:()=>Promise<string|null>;fetcher?:typeof fetch},now=Date.now){
 const unavailable={state:'unavailable',eligible:0,registered:0,pending:0};
 try{
  const list=await port.rpc('rewards_due_google_paid_v1',{p_limit:3});
  if(list.error||!Array.isArray(list.data)||list.data.length>3||list.data.some(v=>typeof v!=='string'||!uuid.test(v))||new Set(list.data).size!==list.data.length)return unavailable;
  if(!list.data.length)return {state:'idle',eligible:0,registered:0,pending:0};
  if(!creds.rcReadKey||typeof creds.rcReadKey!=='string')return unavailable;
  const token=await creds.readToken();if(!token)return unavailable;
  let registered=0,pending=0;
  for(const id of list.data){
   try{
    const result=await processCapturedGooglePaid(port,id,{rcReadKey:creds.rcReadKey,playAccessToken:token,fetcher:createRewardsReadTransport(creds.rcReadKey,token,creds.fetcher)},now());
    if(typeof result==='string'&&uuid.test(result))registered++;else pending++;
   }catch{pending++;}
  }
  // No owner, order, token, event ID, raw provider or credentials in response.
  return {state:'checked',eligible:list.data.length,registered,pending};
 }catch{return unavailable;}
}
