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
