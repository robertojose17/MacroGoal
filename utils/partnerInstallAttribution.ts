import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import * as SecureStore from 'expo-secure-store';
import { supabase } from '@/lib/supabase/client';
import { parsePartnerToken,parsePlayInstallReferrer,encodePartnerToken,type PartnerInstallToken } from './partnerInstallToken';

type Source='APP_STORE'|'PLAY_STORE';
type Pending={owner:string;token:string;platform:Source;saved:number};
const DAY=86400000;
const OWNER=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const key=(owner:string)=>'mg.partner.install.v1.'+owner;
const flights=new Map<string,Promise<void>>();
const completed=new Set<string>(); // in-memory only; no cross-account claim
async function deadline<T>(work:Promise<T>,ms:number):Promise<T|null>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([work,new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),ms)})]);}
 finally{if(timer!==undefined)clearTimeout(timer)}
}
// Fail closed while the program is disabled or unavailable; ordinary signup has no referral UI.
let enabledCache: {value:boolean;until:number}|null=null;
export async function partnerInstallEnabled():Promise<boolean>{
 if(Platform.OS!=='ios')return false;
 if(enabledCache&&enabledCache.until>Date.now())return enabledCache.value;
 try{
  const res=await deadline(Promise.resolve(supabase.rpc('partners_install_enabled_v1')),1800);
  const value=res?.error===null&&res.data===true;
  enabledCache={value,until:Date.now()+60000};
  return value;
 }catch{return false;}
}
type PlayReadResult={status:'complete';referrer:string}|{status:'retryable'|'unavailable'};
let playRead:Promise<PartnerInstallToken|null>|null=null;
export function getAndroidPartnerToken():Promise<PartnerInstallToken|null>{
 if(Platform.OS!=='android')return Promise.resolve(null);
 if(!playRead)playRead=(async()=>{
  let module:{readReferrer():Promise<PlayReadResult>}|null;
  try{module=requireOptionalNativeModule<{readReferrer():Promise<PlayReadResult>}>('MacroGoalInstallReferrer');}
  catch{return null}
  if(!module)return null;
  // Both screen entry and signup share one capture flight. Reconnect just once
  // on a transient native failure/bridge deadline; a definitive/organic result
  // is cached without retry. Signup never awaits this background flight.
  for(let attempt=0;attempt<2;attempt++){
   let result:PlayReadResult|null;
   try{result=await deadline(module.readReferrer(),1500);}
   catch{result={status:'retryable'};}
   if(result?.status==='complete')return parsePlayInstallReferrer(result.referrer);
   if(result!==null&&result?.status!=='retryable')return null;
   if(attempt===0)await new Promise<void>(resolve=>setTimeout(resolve,150));
  }
  return null;
 })();
 return playRead;
}
// Call only with the actual signup response user ID; do not bind an anonymous
// clipboard/referrer to an arbitrary existing signed-in user or log any token.
export async function queueNewSignupPartner(owner:string,token:PartnerInstallToken|null,platform:Source):Promise<void>{
 if(Platform.OS==='web'||!OWNER.test(owner)||!token||!parsePartnerToken(encodePartnerToken(token)))return;
 if((Platform.OS==='ios'&&platform!=='APP_STORE')||(Platform.OS==='android'&&platform!=='PLAY_STORE'))return;
 const pending:Pending={owner,token:encodePartnerToken(token),platform,saved:Date.now()};
 try{await SecureStore.setItemAsync(key(owner),JSON.stringify(pending));}catch{/* normal signup must still work */}
 await claimPendingPartner(owner,pending);
}
export function retryPendingPartner(owner:string):Promise<void>{
 if(Platform.OS==='web'||!OWNER.test(owner)||completed.has(owner))return Promise.resolve();
 return claimPendingPartner(owner);
}
function claimPendingPartner(owner:string,fallback?:Pending):Promise<void>{
 const active=flights.get(owner);
 if(active){
  // Signup may finish after root session hydration began. Retry after the earlier
  // empty queue read rather than dropping this newly owner-bound claim.
  return fallback?active.then(()=>claimPendingPartner(owner,fallback)):active;
 }
 if(completed.has(owner))return Promise.resolve();
 const run=(async()=>{
  try{
   let p=fallback;
   if(!p){const stored=await SecureStore.getItemAsync(key(owner));if(!stored)return;p=JSON.parse(stored) as Pending;}
   const token=parsePartnerToken(p.token);
   if(p.owner!==owner||!token||!Number.isFinite(p.saved)||Date.now()-p.saved>7*DAY||p.saved>Date.now()+60000||((Platform.OS==='ios'&&p.platform!=='APP_STORE')||(Platform.OS==='android'&&p.platform!=='PLAY_STORE'))){await SecureStore.deleteItemAsync(key(owner));return;}
   const {data}=await supabase.auth.getSession();
   if(data.session?.user.id!==owner)return;
   // The backend also requires the exact expected owner, preventing a session-race claim.
   const result=await deadline(Promise.resolve(supabase.rpc('partners_claim_install_v1',{p_slug:token.slug,p_click:token.click,p_platform:p.platform,p_expected_owner:owner})),3000);
   if(!result||result.error)return;
   const status=(result.data as {status?:string}|null)?.status;
   if(status==='claimed'||status==='ineligible'||status==='invalid'){
    completed.add(owner);
    await SecureStore.deleteItemAsync(key(owner));
   }
  }catch{/* no user data or token in logs; retry only for the same account later */}
 })();
 flights.set(owner,run);
 void run.finally(()=>{if(flights.get(owner)===run)flights.delete(owner)});
 return run;
}
