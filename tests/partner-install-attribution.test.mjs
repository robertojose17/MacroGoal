import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {build}=require(process.env.MG_PARTNER_ESBUILD || 'esbuild');
const root=process.cwd();
const modules=await build({
 entryPoints:['utils/partnerInstallAttribution.ts'],bundle:true,write:false,format:'cjs',platform:'node',plugins:[{name:'fixture',setup(b){
  b.onResolve({filter:/^(react-native|expo|expo-secure-store|@\/lib\/supabase\/client)$/},args=>({path:args.path,namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents: ({
  'react-native':'export const Platform=globalThis.fixture.Platform;',
  expo:'export const requireOptionalNativeModule=globalThis.fixture.requireOptionalNativeModule;',
  'expo-secure-store':'export const setItemAsync=globalThis.fixture.setItemAsync,getItemAsync=globalThis.fixture.getItemAsync,deleteItemAsync=globalThis.fixture.deleteItemAsync;',
  '@/lib/supabase/client':'export const supabase=globalThis.fixture.supabase;'
  })[args.path],loader:'js'}));
 }}]
});
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const a=id(1),b=id(2),slug='0123456789abcdef0123456789abcdef',token={slug,click:id(10)};
const raw='MGREF1:'+slug+':'+token.click;
function fixture({os='ios',owner=a,enabled=true,status='claimed',nativeResult='mg_partner='+encodeURIComponent(raw),store=new Map()}={}){
 const events=[],state={owner,enabled,status,nativeResult,fail:false};
 const f={Platform:{OS:os},requireOptionalNativeModule:()=>({readReferrer:async()=>{events.push('readPlay');return state.nativeResult}}),
 setItemAsync:async(k,v)=>{store.set(k,v);events.push('save:'+k)},getItemAsync:async k=>store.get(k)||null,deleteItemAsync:async k=>{store.delete(k);events.push('delete:'+k)},supabase:{auth:{getSession:async()=>({data:{session:state.owner?{user:{id:state.owner}}:null}})},rpc:async(name,args)=>{events.push({name,args});return state.fail?{error:Error('network')}:{error:null,data:name==='partners_install_enabled_v1'?state.enabled:{status:state.status}}}}};
 const ctx={fixture:f,module:{exports:{}},exports:{},console,setTimeout,clearTimeout,Date,Map,Set,Promise};vm.runInNewContext(modules.outputFiles[0].text,ctx);return{...ctx.module.exports,state,events,store};
}
let n=0;const check=async(label,fn)=>{await fn();n++;console.log('PASS',label)};
await check('signup gate hides inactive and unavailable partner program',async()=>{assert.equal(await fixture({enabled:false}).partnerInstallEnabled(),false);assert.equal(await fixture().partnerInstallEnabled(),true);const f=fixture();f.state.fail=true;assert.equal(await f.partnerInstallEnabled(),false)});
await check('iPhone never invokes native Android lookup, owner-bound paste claims exact token once',async()=>{const f=fixture();assert.equal(await f.getAndroidPartnerToken(),null);await f.queueNewSignupPartner(a,token,'APP_STORE');const rpc=f.events.find(e=>e.name==='partners_claim_install_v1');assert.equal(rpc.args.p_expected_owner,a);assert.equal(rpc.args.p_click,token.click);assert.equal(rpc.args.p_platform,'APP_STORE');assert.equal(f.store.size,0);await f.retryPendingPartner(a);assert.equal(f.events.filter(e=>e.name==='partners_claim_install_v1').length,1)});
await check('Android uses official native result once, same token format',async()=>{const f=fixture({os:'android'});const first=await f.getAndroidPartnerToken();assert.equal(first.slug,slug);assert.equal(first.click,token.click);await f.getAndroidPartnerToken();assert.equal(f.events.filter(e=>e==='readPlay').length,1);await f.queueNewSignupPartner(a,first,'PLAY_STORE');assert.equal(f.events.find(e=>e.name==='partners_claim_install_v1').args.p_platform,'PLAY_STORE')});
await check('unrelated, duplicate or malformed Play referrers never sent',async()=>{for(const nativeResult of ['utm_source=organic','mg_partner=not-a-token','mg_partner='+raw+'&mg_partner='+raw,'mg_partner=%ZZ']){const f=fixture({os:'android',nativeResult});assert.equal(await f.getAndroidPartnerToken(),null);await f.queueNewSignupPartner(a,null,'PLAY_STORE');assert.equal(f.events.filter(e=>e.name==='partners_claim_install_v1').length,0)}});
await check('wrong platform rejected locally',async()=>{const f=fixture();await f.queueNewSignupPartner(a,token,'PLAY_STORE');assert.equal(f.events.length,0)});
await check('email verification or logout leaves token scoped to the new owner; other user cannot claim',async()=>{const f=fixture({owner:null});await f.queueNewSignupPartner(a,token,'APP_STORE');assert.equal(f.store.size,1);f.state.owner=b;await f.retryPendingPartner(b);await f.retryPendingPartner(a);assert.equal(f.events.filter(e=>e.name==='partners_claim_install_v1').length,0);f.state.owner=a;await f.retryPendingPartner(a);assert.equal(f.events.find(e=>e.name==='partners_claim_install_v1').args.p_expected_owner,a);assert.equal(f.store.size,0)});
await check('network or unverified status leaves pending, definite rejection clears only this owner',async()=>{const f=fixture({status:'unverified'});await f.queueNewSignupPartner(a,token,'APP_STORE');assert.equal(f.store.size,1);f.state.fail=true;await f.retryPendingPartner(a);assert.equal(f.store.size,1);f.state.fail=false;f.state.status='ineligible';await f.retryPendingPartner(a);assert.equal(f.store.size,0)});
await check('older than 7 days or mismatched owner in secure storage is discarded safely',async()=>{const store=new Map([['mg.partner.install.v1.'+a,JSON.stringify({owner:a,token:raw,platform:'APP_STORE',saved:Date.now()-8*86400000})]]);const f=fixture({store});await f.retryPendingPartner(a);assert.equal(f.events.filter(e=>e.name==='partners_claim_install_v1').length,0);assert.equal(store.size,0)});
await check('web flow never reads native data or queues referrals',async()=>{const f=fixture({os:'web'});await f.getAndroidPartnerToken();await f.queueNewSignupPartner(a,token,'APP_STORE');await f.retryPendingPartner(a);assert.equal(f.events.length,0)});
await check('native source uses explicit Paste control and no direct clipboard read',()=>{const s=fs.readFileSync('components/PartnerPasteReferral.tsx','utf8');assert.match(s,/ClipboardPasteButton/);assert.match(s,/acceptedContentTypes=\{\['plain-text'\]\}/);assert.doesNotMatch(s,/getStringAsync|hasStringAsync|addClipboardListener/);const form=fs.readFileSync('app/auth/signup.tsx','utf8');assert.match(form,/partnerEnabled\?<PartnerPasteReferral/);assert.match(form,/queueNewSignupPartner\(authData.user.id/);assert.match(form,/void \(async\(\)=>/);});
await check('native referrer library uses pinned official Google Play client, closes and times out',()=>{const g=fs.readFileSync('modules/partner-install-referrer/android/build.gradle','utf8');const kt=fs.readFileSync('modules/partner-install-referrer/android/src/main/java/expo/modules/partnerreferrer/PartnerInstallReferrerModule.kt','utf8');assert.match(g,/com.android.installreferrer:installreferrer:2.2/);assert.match(kt,/client.endConnection/);assert.match(kt,/postDelayed/);assert.match(kt,/compareAndSet/);assert.match(kt,/InstallReferrerResponse.OK/)});
console.log(n+' native JS/contract tests passed; no hardware or store install executed');
