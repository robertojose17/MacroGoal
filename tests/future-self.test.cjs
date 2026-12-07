const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const code=(p)=>fs.readFileSync(p,'utf8');
function load(path){
 const {outputText,diagnostics}=ts.transpileModule(code(path),{fileName:path,reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
 assert.deepEqual(diagnostics,[]);
 const m={exports:{}};new Function('module','exports','require',outputText)(m,m.exports,require);return m.exports;
}
const m=load('supabase/functions/future-self/model.ts');
const goal=load('supabase/functions/_shared/future-self-goal.ts');
const SAMPLE='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFqoAAAAASUVORK5CYII=';
test('relative goal signals distinguish formerly identical requests without sending either exact weight',()=>{
 const change=(target)=>goal.relativeLossPercent(190/2.20462,target/2.20462);
 assert.deepEqual([185,180,170,165,145].map(change),[3,5,11,13,24]);
 assert.notDeepEqual(m.body(SAMPLE,change(180)),m.body(SAMPLE,change(170)));
 assert.notDeepEqual(m.body(SAMPLE,change(165)),m.body(SAMPLE,change(145)));
 assert.deepEqual(m.body(SAMPLE,change(180)),m.body(SAMPLE,change(180.2)));
 assert.equal(change(190),null);
 assert.equal(change(100),null);
 assert.equal(goal.relativeLossPercent(86,100),null);
 assert.equal(goal.relativeLossPercent(86,0),null);
 assert.throws(()=>m.body(SAMPLE,31));
});
test('OpenRouter is pinned, does not fail over, receives inline bytes and no raw weight',async()=>{
 let n=0;
 const result=await m.render('mock-credential',SAMPLE,11,async (url,options)=>{
  n++;assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(options.redirect,'error');
  const p=JSON.parse(options.body);
  assert.deepEqual(p.provider,{only:['google-vertex/global'],allow_fallbacks:false,zdr:true});
  assert.equal(p.model,'google/gemini-3.1-flash-image');
  assert.equal(p.messages[0].content[1].image_url.url,SAMPLE);
  assert.match(p.messages[0].content[0].text,/Preserve their face, hair, clothes, pose/);
  assert.doesNotMatch(p.messages[0].content[0].text,/170|190|\buuid\b/);
  return Response.json({choices:[{message:{images:[{image_url:{url:SAMPLE}}]}}]});
 });
 assert.equal(result,SAMPLE);assert.equal(n,1);
});
test('rejects remote output and markup, and fails closed on one provider failure',async()=>{
 assert.equal(m.inlineImage('data:image/svg+xml;base64,aaaa'),false);
 assert.equal(m.inlineImage('data:image/jpeg;base64,YWJj'),false);
 for (const url of ['https://openrouter.ai/hosted-image','data:text/html;base64,aaaa']){
  await assert.rejects(m.render('mock',SAMPLE,3,async()=>Response.json({choices:[{message:{images:[{image_url:{url}}]}}]})));
 }
 let n=0;await assert.rejects(m.render('mock',SAMPLE,11,async()=>{n++;return new Response('disabled',{status:503})}));assert.equal(n,1);
});
test('photo entry stays always open and independent of the saved comparison selector',()=>{
 const card=code('components/PhotoProgressCard.tsx'),ui=code('components/FutureSelfComparison.tsx');
 assert.match(card,/photos\[photos.length - 1\]/);
 assert.match(card,/useFocusEffect\(useCallback\(\(\) => \{\s+void loadPhotos/);
 assert.match(card,/EXPO_PUBLIC_FUTURE_SELF_PILOT === 'true'/);
 assert.match(ui,/data.preview.target_kg/);
 assert.doesNotMatch(ui,/dropdown|Chevron/i);
 for(const p of ['components/FutureSelfComparison.tsx','supabase/functions/future-self/index.ts']) {
  assert.deepEqual(ts.transpileModule(code(p),{fileName:p,reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX}}).diagnostics,[]);
 }
});
test('consent and adult flag precede reservation; purchase telemetry is a manual action',()=>{
 const api=code('supabase/functions/future-self/index.ts'),ui=code('components/FutureSelfComparison.tsx'),sql=code('release-candidates/future-self/pilot.CANDIDATE.sql');
 assert.ok(api.indexOf('args.consent!==true')<api.indexOf("rpc('future_self_reserve'"));
 assert.match(api,/FUTURE_SELF_ZDR_VERIFIED/);
 assert.match(api,/eq\('id',photoId\).eq\('user_id',owner\)/);
 assert.match(ui,/premiumEntry\(source,false,newPremiumFlow\(source,'dashboard'\)\)/);
 assert.match(sql,/REFERENCES public.check_in_photos\(id\) ON DELETE CASCADE/);
 assert.match(sql,/reserved<100/);
 assert.match(sql,/NOT free_preview/);
 assert.match(sql,/REVOKE ALL[\s\S]+FROM PUBLIC, anon, authenticated/);
});
function makeHandler({member=true,ready=true,photoOwner=true,callerAdult=true,paid=false,freeUsed=false}={}){
 const events=[];const id='11111111-1111-1111-1111-111111111111';const other='22222222-2222-2222-2222-222222222222';
 const bytes=Buffer.from(SAMPLE.split(',')[1],'base64');
 let saved=null;
 let target=77;
 const generated_at='2026-12-06T21:00:00+00:00';
 const access=()=>({free_used:freeUsed,requires_premium:freeUsed&&!paid});
 const masks=()=>{
  const tables={future_self_pilot_members:member?{user_id:id}:null,users:{date_of_birth:callerAdult?'1990-01-01':'2020-01-01',goal_weight:target,weight_unit:'lb'},check_in_photos:photoOwner?{check_in_id:other}:null,check_ins:{weight:86}};
  return {auth:{getUser:async(token)=>({data:{user:token==='fixture'?{id,is_anonymous:false}:null}})},
   from(name){const api={select(){return api;},eq(k,v){events.push([name,k,v]);return api;},limit(){return api;},gt(){return api;},maybeSingle:async()=>({data:name==='future_self_previews'?saved:tables[name]??null})};return api;},
   async rpc(name,args){
    events.push([name,args]);
    if(name==='future_self_access')return {data:access()};
    if(name==='future_self_reserve'){
     if(saved&&saved.source_photo_id===args.p_photo&&saved.change_pct===args.p_change_pct&&saved.prompt_revision===args.p_prompt_revision)return {data:{code:'already_current'}};
     return {data:access().requires_premium?{code:'premium'}:{id:other,free_preview:!freeUsed}};
    }
    if(name==='future_self_report')return {data:!!saved&&args.p_owner===id&&args.p_generated_at===generated_at};
    if(name==='future_self_finish'){
     freeUsed=true;saved={image:args.p_image,target_kg:args.p_target,source_photo_id:args.p_photo,change_pct:args.p_change_pct,prompt_revision:args.p_prompt_revision,generated_at};return {data:{...access(),generated_at}};
    }
    return {data:true};
   },
  };
 };
 const tsx=ts.transpileModule(code('supabase/functions/future-self/index.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 let handle;
 const Deno={env:{get:n=>({SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'not-real',SUPABASE_ANON_KEY:'not-real',FUTURE_SELF_OPENROUTER_KEY:ready?'fixture':undefined,FUTURE_SELF_ZDR_VERIFIED:ready?'true':'false'})[n]},serve:h=>{handle=h;}};
 const request=async (url,opts)=>{events.push(['fetch',url,opts.headers.Authorization]);return new Response(bytes,{headers:{'Content-Type':'image/png','Content-Length':String(bytes.length)}})};
 const requireFixture=(ref)=>ref.endsWith('model.ts')?{...m,render:async(...args)=>{events.push(['provider',args[0],args[2]]);return SAMPLE;}}:ref.endsWith('future-self-goal.ts')?goal:{createClient:masks};
 new Function('require','exports','Deno','fetch',tsx)(requireFixture,{},Deno,request);
 const req=(body,token='fixture')=>handle(new Request('https://example.invalid/functions/v1/future-self',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(body)}));
 const get=()=>handle(new Request('https://example.invalid/functions/v1/future-self',{headers:{Authorization:'Bearer fixture'}}));
 const options=()=>handle(new Request('https://example.invalid/functions/v1/future-self',{method:'OPTIONS',headers:{
   Origin:'https://example.test','Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,apikey,cache-control,content-type',
 }}));
 return {events,req,get,options,newPhoto:other,changeGoal(kg){target=kg;},activatePremium(){paid=true;},payload:{photo_id:id,source_kg:86,target_kg:77,consent:true,own_adult_photo:true}};
}
test('synthetic end to end verifies owner, reads original and saves exactly one delivered preview',async()=>{
 const h=makeHandler();const res=await h.req(h.payload);assert.equal(res.status,200);
 const j=await res.json();assert.equal(j.preview.image,SAMPLE);assert.equal(j.preview.target_kg,77);
 assert.equal(res.headers.get('cache-control'),'private, no-store');
 const names=h.events.map(x=>x[0]);
 assert.deepEqual(names.filter(x=>['fetch','future_self_reserve','provider','future_self_finish'].includes(x)),['fetch','future_self_reserve','provider','future_self_finish']);
});
test('auth, consent, owner, adult and route failures never invoke the model or reserve budget',async()=>{
 for(const [setup,overrides,token,status] of [
   [{},{},'anon',401],
   [{},{consent:false},'fixture',400],
   [{},{target_kg:70},'fixture',422],
   [{photoOwner:false},{},'fixture',422],
   [{callerAdult:false},{},'fixture',404],
   [{member:false},{},'fixture',404],
   [{ready:false},{},'fixture',503],
 ]){
  const h=makeHandler(setup);
  assert.equal((await h.req({...h.payload,...overrides},token)).status,status);
  assert.deepEqual(h.events.filter(x=>['future_self_reserve','provider'].includes(x[0])),[]);
 }
});

test('a paid account can create a second preview immediately after its free delivery',async()=>{
 const h=makeHandler({paid:true});
 const before=await (await h.get()).json();
 assert.deepEqual([before.free_used,before.requires_premium],[false,false]);
 const first=await (await h.req(h.payload)).json();
 assert.deepEqual([first.free_used,first.requires_premium],[true,false]);
 const refreshed=await (await h.get()).json();
 assert.deepEqual([refreshed.free_used,refreshed.requires_premium],[true,false]);
 assert.equal((await h.req({...h.payload,photo_id:h.newPhoto})).status,200);
});
test('a free user cannot generate again until a provider-verified purchase is reflected',async()=>{
 const h=makeHandler();
 const first=await (await h.req(h.payload)).json();
 assert.deepEqual([first.free_used,first.requires_premium],[true,true]);
 const denied=await h.req({...h.payload,photo_id:h.newPhoto});
 assert.equal(denied.status,409);assert.deepEqual(await denied.json(),{code:'premium'});
 assert.equal(h.events.filter(x=>x[0]==='provider').length,1);
 h.activatePremium();
 const refreshed=await (await h.get()).json();
 assert.deepEqual([refreshed.free_used,refreshed.requires_premium],[true,false]);
 const second=await (await h.req({...h.payload,photo_id:h.newPhoto})).json();
 assert.deepEqual([second.free_used,second.requires_premium],[true,false]);
});
test('status, reserve and finish share one verified entitlement predicate and UI refreshes before upselling',()=>{
 const sql=code('release-candidates/future-self/pilot.CANDIDATE.sql');
 const ui=code('components/FutureSelfComparison.tsx');
 assert.match(sql,/environment='PRODUCTION' AND status='active' AND expiration_at>now\(\)[\s\S]+entitlement_ids && ARRAY\['pro','Macrogoal Pro','macrogoal_pro','premium'\]/);
 assert.equal((sql.match(/public\.future_self_has_premium\(p_owner\)/g)||[]).length,3);
 assert.match(ui,/if\(res\.json\.requires_premium\)await offerIfNeeded\(epoch\)/);
 assert.match(ui,/withRevenueCatUser\(owner,sdk=>sdk.getCustomerInfo\(\)\)/);
 assert.match(ui,/if\(premiumEntitlement\(info\)\)\{[\s\S]*?syncing[\s\S]*?return;[\s\S]*?openPremium\(\)/);
});

test('browser allows every custom fetch header and keeps responses private',async()=>{
 const res=await makeHandler().options();
 assert.equal(res.status,204);
 const allowed=res.headers.get('access-control-allow-headers').split(',').map(s=>s.trim().toLowerCase());
 for(const h of ['authorization','apikey','content-type','cache-control'])assert.ok(allowed.includes(h),h);
 assert.equal(res.headers.get('cache-control'),'private, no-store');
});
test('in-app flag submits only a category and owned preview version, never a photo or provider call',async()=>{
 const h=makeHandler();
 const created=(await (await h.req(h.payload)).json()).preview;
 const providerCount=h.events.filter(x=>x[0]==='provider').length;
 const payload={action:'report',generated_at:created.generated_at,reason:'inappropriate'};
 const res=await h.req(payload);
 assert.equal(res.status,200);assert.deepEqual(await res.json(),{reported:true});
 const rpc=h.events.find(x=>x[0]==='future_self_report');
 assert.deepEqual(Object.keys(rpc[1]).sort(),['p_generated_at','p_owner','p_reason']);
 assert.equal((await h.req({...payload,reason:'unrecognized'})).status,400);
 assert.equal((await h.req({...payload,generated_at:'2025-12-06T21:00:00Z'})).status,409);
 assert.equal((await h.req(payload,'not-the-owner')).status,401);
 assert.equal(h.events.filter(x=>x[0]==='provider').length,providerCount);
});

test('same photo and indistinguishable model goal reuses the saved result before the paid gate',async()=>{
 const h=makeHandler();assert.equal((await h.req(h.payload)).status,200);
 h.changeGoal(77.1);
 const duplicate=await h.req({...h.payload,target_kg:77.1});
 assert.equal(duplicate.status,409);assert.deepEqual(await duplicate.json(),{code:'already_current'});
 assert.equal(h.events.filter(x=>x[0]==='provider').length,1);
 const data=await (await h.get()).json();
 assert.equal(data.preview.target_kg,77);
 assert.equal(data.target_kg,77.1);
 const sql=code('release-candidates/future-self/pilot.CANDIDATE.sql');
 assert.ok(sql.indexOf("jsonb_build_object('code','already_current')")<sql.indexOf("jsonb_build_object('code','premium')"));
 const ui=code('components/FutureSelfComparison.tsx');
 assert.match(ui,/PrivateZoomablePanPhoto.*resizeMode="contain"/);
 assert.match(ui,/resizeMode="contain" source=\{\{uri:data\.preview\.image\}\}/);
});
