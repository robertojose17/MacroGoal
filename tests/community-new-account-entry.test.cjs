const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const m={};
new Function('exports',ts.transpileModule(fs.readFileSync('features/communityPrivacyV2/communityPrivacyRolloutController.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(m);
const tick=()=>new Promise(r=>setImmediate(r));
const account=id=>({userId:id,sessionKey:'session:'+id,accessToken:'test:'+id,isAnonymous:false,expiresAtSeconds:Date.now()/1000+60});
function setup(eligibility){
  let session=account('owner'),listener=()=>{};
  const auth={getSnapshot:()=>({status:session?'ready':'signed_out',session}),getSession:async()=>session,subscribe:f=>{listener=f;return()=>{};},start(){listener();},stop(){}};
  const rollout=m.createCommunityPrivacyRolloutController({requested:true,requireGeneral:true,createAuthBinding:()=>auth,eligibility});
  return {rollout,switchOwner:id=>{session=id?account(id):null;listener();}};
}
const enabled={version:1,enabled:true,rollout:'general'},closed={version:1,enabled:false,rollout:'closed'};
test('profile previously missing: same-owner completion revalidates a closed gate without a login or fallback reader',async t=>{
 let saved=false,calls=0;
 const {rollout}=setup(async()=>{calls++;return saved?enabled:closed;}); t.after(rollout.stop);
 rollout.start();await tick();
 assert.equal(rollout.getSnapshot().status,'error');
 assert.throws(rollout.getScope,/unavailable/);
 saved=true;rollout.revalidateOwner('owner');await tick();
 assert.equal(rollout.getSnapshot().mode,'protected');
 assert.equal(calls,2);
 rollout.revalidateOwner('owner');await tick();assert.equal(calls,2);
 const scope=rollout.getScope();scope.assertActor('owner');assert.throws(()=>scope.assertActor('other'),/unavailable/);scope.release();
});
test('profile committed while first verification is still pending: stale closed result cannot block newly eligible owner',async t=>{
 let calls=0,release,firstSignal;
 const {rollout}=setup((_session,signal)=>++calls===1?new Promise(r=>{release=r;firstSignal=signal;}):Promise.resolve(enabled));t.after(rollout.stop);
 rollout.start();await tick();assert.equal(rollout.getSnapshot().status,'pending');
 rollout.revalidateOwner('owner');await tick();assert.equal(firstSignal.aborted,true);
 release(closed);await tick();assert.equal(rollout.getSnapshot().mode,'protected');
});
test('different owner, sign-out and closed gate never enable unprotected readers',async t=>{
 let calls=0,release;
 const {rollout,switchOwner}=setup(async s=>{calls++;return calls===2?new Promise(r=>release=r):s.userId==='owner'?closed:enabled;});t.after(rollout.stop);
 rollout.start();await tick();
 rollout.revalidateOwner('other');await tick();assert.equal(calls,1);
 rollout.revalidateOwner('owner');await tick();switchOwner('other');await tick();
 release(enabled);await tick();assert.equal(rollout.getSnapshot().actorId,'other');
 switchOwner(null);await tick();rollout.revalidateOwner('owner');assert.equal(calls,3);assert.throws(rollout.getScope,/unavailable/);
});
test('route wires authorized recovery and keeps loading/error shells independent of protected readers',()=>{
 const read=p=>fs.readFileSync(p,'utf8');
 const root=read('app/_layout.tsx'),confirm=root.slice(root.indexOf('const confirmOnboarding'),root.indexOf('const hasNavigatedRef'));
 assert.match(confirm,/onboarding_completed !== true[^\n]*return false;\s*revalidateCommunityPrivacyOwner\(owner\);/);
 for(const version of ['', '.ios','.android']) {
  const profile=read(`app/(tabs)/profile${version}.tsx`);
  assert.match(profile,/CommunityPrivacyRolloutBoundary unavailable=.*OwnerProfilePersonalSurface/);
  assert.match(profile,/ProtectedReaderBoundary.*unavailable=.*OwnerProfilePersonalSurface/);
  assert.match(profile,/setUser\(authUser\);\s*setLoading\(false\);[\s\S]*const \[postsResult,followersResult,followingResult\]/);
  assert.match(profile,/postsState==='ready' \? t\('localization.profileUi.emptyAchievements'\)/);
 }
 const personal=read('features/communityPrivacyV2/OwnerProfilePersonalSurface.tsx');
 assert.match(personal,/\.eq\('id',actor\)\.maybeSingle/);assert.match(personal,/after\.data\.user\?\.id!==actor/);
 assert.doesNotMatch(personal,/social_|getCommunityPrivacyScope|remainingCommunityReads/);
 assert.match(personal,/router\.push\('\/settings'\)/);
 const social=read('app/(tabs)/check-ins.tsx');
 const wrapper=social.slice(social.indexOf('export default function CommunityScreen'),social.indexOf('function CommunityScreenContent'));
 assert.match(wrapper,/unavailable=.*CommunityShell/);assert.doesNotMatch(wrapper,/Try again|privacyCopy\.retry/);
 assert.match(social,/privacyErrors\.friends \? privacyCopy\.unavailable\s*: followingCount === null \?[^\n]+\n\s*: socialSpanish\?'Busca a tu primer amigo/);
});
test('reentering after auth verification error repeats binding verification before eligibility',async t=>{
 let notify=()=>{},refreshes=0,checks=0,state={status:'error',session:null};
 const auth={getSnapshot:()=>state,getSession:async()=>state.session,subscribe:f=>{notify=f;return()=>{};},start(){notify();},stop(){},
  async refresh(){refreshes++;state={status:'ready',session:account('owner')};notify();}};
 const rollout=m.createCommunityPrivacyRolloutController({requested:true,requireGeneral:true,createAuthBinding:()=>auth,
  eligibility:async()=>{checks++;return enabled;}});
 t.after(rollout.stop);
 rollout.start();await tick();
 assert.equal(rollout.getSnapshot().status,'error');assert.equal(checks,0);assert.throws(rollout.getScope,/unavailable/);
 rollout.revalidateOwner('owner');await tick();
 assert.equal(refreshes,1);assert.equal(checks,1);assert.equal(rollout.getSnapshot().mode,'protected');
});
