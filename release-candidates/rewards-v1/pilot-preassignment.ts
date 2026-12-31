import {RC_PROJECT,GOOGLE_MONTHLY,APPLE_MONTHLY} from './verified-catalog.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object=(v:unknown):Record<string,unknown>|null=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
export type PilotSlot={store:'ios'|'android';product:string};
export type PilotCheck={decision:'eligible'|'treatment'|'control'|'closed';version:string};
type Actor={id:string;is_anonymous?:boolean};
export type PilotPorts={
  authenticate:(token:string)=>Promise<Actor|null>;
  preflight:(owner:string,slot:PilotSlot)=>Promise<PilotCheck>;
  history:(owner:string)=>Promise<{owner:string;checkedAt:number;complete:true;empty:true}|null>;
  assign:(owner:string,slot:PilotSlot,version:string,checkedAt:number)=>Promise<unknown>;
  now:()=>number;
};
export function exactPilotSlot(store:unknown,product:unknown):PilotSlot|null{
 if(store==='ios'&&product===APPLE_MONTHLY.rcProductId)return {store,product};
 if(store==='android'&&product===GOOGLE_MONTHLY.rcProductId)return {store,product};
 return null;
}
// Fail closed on any purchase/subscription history (including expired/annual,
// promotional, sandbox, transferred) or an ambiguous identity. No user data
// retained. All seven calls bounded, exact same RC project/customer, no writes.
// 404 is unknown, never proof of eligibility. An anonymous alias may represent
// an existing store identity, so this conservative pilot rejects all aliases
// other than the exact verified account until cross-alias provenance is proven.
export async function verifyEmptyRevenueCatHistory(owner:string,key:string,fetcher:typeof fetch=fetch,now=Date.now){
 if(!uuid.test(owner)||!key.trim())return null;
 const checkedAt=now(),signal=AbortSignal.timeout(3500);
 const base='https://api.revenuecat.com/v2/projects/'+RC_PROJECT+'/customers/'+encodeURIComponent(owner);
 const read=async(path:string)=>{
   const r=await fetcher(base+path,{headers:{Authorization:'Bearer '+key,Accept:'application/json'},method:'GET',redirect:'error',signal});
   if(r.status!==200)return null;return object(await r.json());
 };
 const list=(v:Record<string,unknown>|null)=>v?.object==='list'&&v.next_page===null&&Array.isArray(v.items)?v.items:null;
 try{
   const customer=await read('');
   if(customer?.object!=='customer'||customer.id!==owner)return null;
   const aliases=list(await read('/aliases?limit=100'));
   if(!aliases||aliases.length>1||aliases.some(x=>{const row=object(x);return row?.object!=='customer.alias'||row.id!==owner}))return null;
   // Do not filter by active state; history that ended still disqualifies.
   const histories=await Promise.all(['production','sandbox'].flatMap(env=>['subscriptions','purchases'].map(kind=>read('/'+kind+'?limit=100&environment='+env))));
   if(histories.some(x=>list(x)?.length!==0))return null;
   // Re-read aliases to catch an identity merge during provider reads.
   const after=list(await read('/aliases?limit=100'));
   if(!after||JSON.stringify(after)!==JSON.stringify(aliases)||now()-checkedAt>3500)return null;
   return {owner,checkedAt,complete:true as const,empty:true as const};
 }catch{return null;}
}
export async function decidePilot(token:string,slot:PilotSlot,ports:PilotPorts){
 const closed={decision:'closed' as const};
 if(!/^\S{1,12000}$/.test(token)||!exactPilotSlot(slot.store,slot.product))return closed;
 try{
  const actor=await ports.authenticate(token);
  if(!actor||actor.is_anonymous!==false||!uuid.test(actor.id))return closed;
  const pre=await ports.preflight(actor.id,slot);
  if(!pre||!/^\d+$/.test(pre.version))return closed;
  // Already assigned control/treatment remains stable, but database preflight
  // still requires enabled exact plan, active owner and no prior purchase.
  if(pre.decision==='control')return {owner:actor.id,decision:pre.decision};
  if(pre.decision!=='eligible'&&pre.decision!=='treatment')return closed;
  const proof=await ports.history(actor.id);
  if(!proof||proof.owner!==actor.id||proof.complete!==true||proof.empty!==true||
      !Number.isSafeInteger(proof.checkedAt)||proof.checkedAt>ports.now()||ports.now()-proof.checkedAt>5000)return closed;
  const again=await ports.authenticate(token);
  if(again?.id!==actor.id||again.is_anonymous!==false)return closed;
  const result=await ports.assign(actor.id,slot,pre.version,proof.checkedAt);
  return result==='treatment'||result==='control'?{owner:actor.id,decision:result}:closed;
 }catch{return closed;}
}
export function createPilotHandler(ports:PilotPorts){
 return async(req:Request)=>{
  const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info'};
  const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(req.method!=='POST')return reply(405,{decision:'closed'});
  const token=/^Bearer (\S{1,12000})$/i.exec(req.headers.get('authorization')??'')?.[1];
  if(!token)return reply(401,{decision:'closed'});
  if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')??'')||!req.body||Number(req.headers.get('content-length')??0)>256)return reply(400,{decision:'closed'});
  try{
   const reader=req.body.getReader();let bytes=0,content='';const decoder=new TextDecoder('utf8',{fatal:true});
   for(;;){const r=await reader.read();if(r.done)break;bytes+=r.value.byteLength;if(bytes>256){await reader.cancel();return reply(400,{decision:'closed'});}content+=decoder.decode(r.value,{stream:true});}
   const b=object(JSON.parse(content+decoder.decode()));
   if(!b||Object.keys(b).length!==2)return reply(400,{decision:'closed'});
   const slot=exactPilotSlot(b.store,b.product);
   if(!slot)return reply(400,{decision:'closed'});
   return reply(200,await decidePilot(token,slot,ports));
  }catch{return reply(400,{decision:'closed'});}
 };
}
