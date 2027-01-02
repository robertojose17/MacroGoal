// Defense in depth: the Play identity is app-scoped but can technically refund
// or cancel. Only these narrowly constructed routes can receive its credential.
// No service HTTP call from Rewards may follow a redirect or take a caller URL.
import {GOOGLE_MONTHLY as plan,RC_PROJECT} from './verified-catalog.ts';
const playBase='https://androidpublisher.googleapis.com/androidpublisher/v3/applications/'+encodeURIComponent(plan.bundleOrPackage);
const rcBase='https://api.revenuecat.com/v2/projects/'+RC_PROJECT+'/subscriptions';
const orderPattern=/^GPA\.\d{4}-\d{4}-\d{4}-\d{5}(?:\.\.\d+)?$/;
const tokenPattern=/^[A-Za-z0-9._~+=:-]{1,4096}$/;
const safeToken=(segment:string):boolean=>{
 try{const parsed=decodeURIComponent(segment);return parsed!=='.'&&parsed!=='..'&&tokenPattern.test(parsed)&&encodeURIComponent(parsed)===segment;}catch{return false;}
};
const deny=():never=>{throw Error('rewards_provider_route_denied')};
function authorized(input:RequestInfo|URL,init:RequestInit|undefined,method:'GET'|'POST',key:string):string{
 if(typeof input!=='string'||!init||init.method!==method||init.redirect!=='error'||typeof key!=='string'||!key||
  new Headers(init.headers).get('authorization')!=='Bearer '+key) return deny();
 if(method==='GET'&&init.body!=null)return deny();
 return input;
}
export function createRewardsReadTransport(rcReadKey:string,playAccessToken:string,request:typeof fetch=fetch):typeof fetch{
 return async(input,init)=>{
  if(typeof input!=='string')return deny();
  if(input.startsWith(rcBase+'?')){
   authorized(input,init,'GET',rcReadKey);
   const url=new URL(input);const keys=[...url.searchParams.keys()];
   if(url.origin!=='https://api.revenuecat.com'||url.pathname!==new URL(rcBase).pathname||url.hash||url.username||url.password||
    keys.length!==1||keys[0]!=='store_subscription_identifier'||!orderPattern.test(url.searchParams.get(keys[0])??''))return deny();
  }else{
   authorized(input,init,'GET',playAccessToken);
   const orderPrefix=playBase+'/orders/',tokenPrefix=playBase+'/purchases/subscriptionsv2/tokens/';
   if(input.startsWith(orderPrefix)){
    if(!orderPattern.test(input.slice(orderPrefix.length)))return deny();
   }else if(input.startsWith(tokenPrefix)){
    if(!safeToken(input.slice(tokenPrefix.length)))return deny();
   }else return deny();
  }
  return request(input,init);
 };
}
type Context={etag:string;deferDuration:string;validateOnly:boolean};
const keysMatch=(v:unknown,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.sort().join(',');
export function createBoundRewardsDeferralTransport(opts:{token:string;orderId:string;accessToken:string;expected:Context;expectedExpiry:string;
 allowApply:boolean;guardApply?:()=>Promise<boolean>;request?:typeof fetch}):typeof fetch{
 const tokenSegment=encodeURIComponent(opts.token);
 if(!safeToken(tokenSegment)||!orderPattern.test(opts.orderId)||!opts.expected.etag||opts.expected.validateOnly!==true||
  !/^\d+s$/.test(opts.expected.deferDuration)||!Number.isFinite(Date.parse(opts.expectedExpiry)))return deny();
 const tokenUrl=playBase+'/purchases/subscriptionsv2/tokens/'+tokenSegment,orderUrl=playBase+'/orders/'+opts.orderId;
 const request=opts.request??fetch;
 let validateSent=false,validated=false,applySent=false;
 return async(input,init)=>{
  if(init?.method==='GET'){
   const url=authorized(input,init,'GET',opts.accessToken);
   if(url!==tokenUrl&&url!==orderUrl)return deny();
   return request(input,init);
  }
  const url=authorized(input,init,'POST',opts.accessToken);
  if(url!==tokenUrl+':defer'||typeof init?.body!=='string'||new Headers(init.headers).get('content-type')!=='application/json')return deny();
  let body:unknown;
  try{body=JSON.parse(init.body);}catch{return deny();}
  if(!keysMatch(body,['deferralContext']))return deny();
  const d=(body as {deferralContext:Context}).deferralContext;
  if(!keysMatch(d,['etag','deferDuration','validateOnly'])||d.etag!==opts.expected.etag||d.deferDuration!==opts.expected.deferDuration)return deny();
  if(d.validateOnly===true){
   if(validateSent||applySent)return deny();validateSent=true;
   const result=await request(input,init);
   if(result.ok)try{
    const json=await result.clone().json();
    const items=json?.itemExpiryTimeDetails;
    validated=Array.isArray(items)&&items.length===1&&items[0]?.productId===plan.storeProductId&&
      Date.parse(items[0]?.expiryTime)===Date.parse(opts.expectedExpiry);
   }catch{validated=false;}
   return result;
  }else if(d.validateOnly===false){
   if(opts.allowApply!==true||!validated||applySent||!opts.guardApply)return deny();
   // Consume the one permitted apply attempt before asynchronous fencing.
   applySent=true;
   if(await opts.guardApply()!==true)return deny();
  }else return deny();
  return request(input,init);
 };
}
