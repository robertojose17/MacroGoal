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
const SAMPLE='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFqoAAAAASUVORK5CYII=';
test('190 to 185 is subtler than 190 to 170; unchanged or gain never call a loss renderer',()=>{
 assert.equal(m.scenario(190/2.20462,185/2.20462),'subtle');
 assert.equal(m.scenario(190/2.20462,170/2.20462),'moderate');
 assert.equal(m.scenario(190/2.20462,190/2.20462),null);
 assert.equal(m.scenario(86,100),null);
 assert.equal(m.scenario(86,0),null);
});
test('OpenRouter is pinned, does not fail over, receives inline bytes and no raw weight',async()=>{
 let n=0;
 const result=await m.render('mock-credential',SAMPLE,'moderate',async (url,options)=>{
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
  await assert.rejects(m.render('mock',SAMPLE,'subtle',async()=>Response.json({choices:[{message:{images:[{image_url:{url}}]}}]})));
 }
 let n=0;await assert.rejects(m.render('mock',SAMPLE,'moderate',async()=>{n++;return new Response('disabled',{status:503})}));assert.equal(n,1);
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
function makeHandler({member=true,ready=true,photoOwner=true,callerAdult=true}={}){
 const events=[];const id='11111111-1111-1111-1111-111111111111';const other='22222222-2222-2222-2222-222222222222';
 const bytes=Buffer.from(SAMPLE.split(',')[1],'base64');
 const masks=()=>{
  const tables={future_self_pilot_members:member?{user_id:id}:null,users:{date_of_birth:callerAdult?'1990-01-01':'2020-01-01',goal_weight:77,weight_unit:'lb'},check_in_photos:photoOwner?{check_in_id:other}:null,check_ins:{weight:86}};
  return {auth:{getUser:async(token)=>({data:{user:token==='fixture'?{id,is_anonymous:false}:null}})},
   from(name){const api={select(){return api;},eq(k,v){events.push([name,k,v]);return api;},limit(){return api;},gt(){return api;},maybeSingle:async()=>({data:tables[name]??null})};return api;},
   async rpc(name,args){events.push([name,args]);return name==='future_self_reserve'?{data:{id:other,free_preview:true}}:{data:true};},
  };
 };
 const tsx=ts.transpileModule(code('supabase/functions/future-self/index.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 let handle;
 const Deno={env:{get:n=>({SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'not-real',SUPABASE_ANON_KEY:'not-real',FUTURE_SELF_OPENROUTER_KEY:ready?'fixture':undefined,FUTURE_SELF_ZDR_VERIFIED:ready?'true':'false'})[n]},serve:h=>{handle=h;}};
 const request=async (url,opts)=>{events.push(['fetch',url,opts.headers.Authorization]);return new Response(bytes,{headers:{'Content-Type':'image/png','Content-Length':String(bytes.length)}})};
 const requireFixture=(ref)=>ref.endsWith('model.ts')?{...m,render:async(...args)=>{events.push(['provider',args[0],args[2]]);return SAMPLE;}}:{createClient:masks};
 new Function('require','exports','Deno','fetch',tsx)(requireFixture,{},Deno,request);
 const req=(body,token='fixture')=>handle(new Request('https://example.invalid/functions/v1/future-self',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(body)}));
 return {events,req,payload:{photo_id:id,source_kg:86,target_kg:77,consent:true,own_adult_photo:true}};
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
