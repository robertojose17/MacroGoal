'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript');
const root=path.resolve(__dirname,'..');
const compile=file=>ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const plain=x=>JSON.parse(JSON.stringify(x));
const product=(category='generic',extra={})=>({code:'123',product_name:'Apple, raw',_source:'usda',_usda_fdc_id:'123',_usda_mass_basis_v1:'100g',_search_category:category,_portion_evidence:{version:1,provider:'usda',fdcId:'123',foodDescription:'Apple, raw',portions:[{amount:1,grams:182,description:'medium'}]},...extra});
const ok=(products,category='generic',status='complete')=>new Response(JSON.stringify({products,category,status,ranking_version:'food-v2',...(status==='partial'?{providers:{db:'unavailable',usda:'ok',off:'ok'}}:{})}));
const unavailable=()=>new Response(JSON.stringify({status:'partial',products:[]}),{status:503});
const denied=()=>new Response(JSON.stringify({status:'update_required',error:'SEARCH_REVIEW_UPDATE_REQUIRED'}),{status:409});
function harness(){
 let now=10000000,calls=[],reply=()=>unavailable(),block;
 const disk=new Map();
 const storage={async getItem(k){return disk.get(k)??null;},async multiSet(pairs){if(block)await block;for(const [k,v] of pairs)disk.set(k,v);},async multiRemove(keys){for(const k of keys)disk.delete(k);},async removeItem(k){disk.delete(k);},async setItem(k,v){disk.set(k,v);}};
 class Clock extends Date{static now(){return now;}}
 const common={console:{log(){},warn(){}},Date:Clock,AbortController,Request,Response,setTimeout,clearTimeout,Error,TypeError};
 const load=(file,mocks)=>{const module={exports:{}};vm.runInNewContext(compile(file),{...common,module,exports:module.exports,require:id=>{if(!(id in mocks))throw Error(id);return mocks[id];},fetch:async(_url,init)=>{calls.push(JSON.parse(init.body));return reply();}});return module.exports;};
 const cache=load('utils/foodSearchCache.ts',{'@react-native-async-storage/async-storage':storage});
 const search=load('utils/foodSearchHybrid.ts',{'./foodSearchCache':cache,'@/lib/supabase/client':{SUPABASE_PROJECT_URL:'https://fixture.invalid',supabasePublicKey:'fixture'}});
 const searchFor=async(query='apple',category='generic',forceRefresh=false,signal=new AbortController().signal)=>{
  const state={saved:null,live:null,errors:[],outcomes:[]};
  await search.hybridSearch(query,{onLocalCacheHit:p=>state.saved=plain(p),onSupabaseHit:p=>state.live=plain(p),onError:(_stage,e)=>state.errors.push(e.message),onComplete:o=>state.outcomes.push(o)},signal,category,{forceRefresh});
  return state;
 };
 return {cache,searchFor,calls,disk,reply:r=>reply=r,advance:ms=>now+=ms,blockWrites:p=>block=p};
}
test('verified complete cached results retain exact macros/portion evidence; query/category exact, TTL 24h',async()=>{
 const h=harness(),p=product();await h.cache.setLocalCache('  Apple  ',[p],'generic');assert.deepEqual(plain(await h.cache.getLocalCache('apple','generic')),[p]);assert.equal(await h.cache.getLocalCache('apple','barcode'),null);assert.equal(await h.cache.getLocalCache('apple pie','generic'),null);h.advance(86400001);assert.equal(await h.cache.getLocalCache('apple','generic'),null);
});
test('private/manual, raw internal row, wrong category and unverified USDA basis never persist',async()=>{
 for(const patch of [{_manual_food_id:'private'},{_manual_owner_id:'other'},{_db_row:{id:'raw'}},{_search_category:'restaurant'},{_usda_mass_basis_v1:undefined}]){
  const h=harness();await h.cache.setLocalCache('apple',[product()],'generic');await h.cache.setLocalCache('apple',[product('generic',patch)],'generic');assert.deepEqual(plain(await h.cache.getLocalCache('apple','generic')),[]);
 }
});
test('existing untrusted cached entry cannot be reused even after upgrade',async()=>{
 const h=harness();await h.cache.setLocalCache('apple',[product()],'generic');const key=[...h.disk.keys()].find(k=>k.includes('category:'));const entry=JSON.parse(h.disk.get(key));entry.products[0]._manual_owner_id='other';h.disk.set(key,JSON.stringify(entry));assert.equal(await h.cache.getLocalCache('apple','generic'),null);
});
test('cold failure is an error not an empty catalog; repeat cold always asks live',async()=>{
 const h=harness();for(let i=0;i<2;i++){const r=await h.searchFor();assert.equal(r.saved,null);assert.equal(r.live,null);assert.deepEqual(r.outcomes,['failed']);assert.deepEqual(r.errors,['SEARCH_SOURCES_UNAVAILABLE']);}assert.equal(h.calls.length,2);
});
test('warm 503 retains same cached results; automatic exact repeat uses cache, explicit retry bypasses',async()=>{
 const h=harness(),p=product();await h.cache.setLocalCache('apple',[p],'generic');const a=await h.searchFor();assert.deepEqual(a.saved,[p]);assert.deepEqual(a.outcomes,['cache_only']);assert.equal(h.calls.length,1);const b=await h.searchFor(' APPLE ');assert.deepEqual(b.saved,[p]);assert.deepEqual(b.outcomes,['cache_only']);assert.equal(h.calls.length,1);h.reply(()=>ok([product('generic',{product_name:'Apple corrected'})]));const c=await h.searchFor('apple','generic',true);assert.equal(h.calls.length,2);assert.equal(c.live[0].product_name,'Apple corrected');assert.deepEqual(c.outcomes,['live_complete']);const d=await h.searchFor();assert.equal(h.calls.length,3);assert.deepEqual(d.outcomes,['live_complete']);
});
test('offline network error cooldown applies only to same query/category; expires after 15s',async()=>{
 const h=harness();await h.cache.setLocalCache('apple',[product()],'generic');await h.cache.setLocalCache('apple',[product('barcode')],'barcode');h.reply(()=>{throw new TypeError('Network request failed');});await h.searchFor();await h.searchFor();assert.equal(h.calls.length,1);await h.searchFor('apple','barcode');assert.equal(h.calls.length,2);h.advance(15001);await h.searchFor();assert.equal(h.calls.length,3);
});
test('partial fresh server replaces cached results but never persists or schedules complete',async()=>{
 const h=harness();await h.cache.setLocalCache('apple',[product()],'generic');h.reply(()=>ok([product('generic',{product_name:'Partial'})],'generic','partial'));const a=await h.searchFor();assert.deepEqual(a.outcomes,['live_partial']);assert.equal(a.live[0].product_name,'Partial');assert.deepEqual(a.errors,['SEARCH_PARTIAL']);assert.equal((await h.cache.getLocalCache('apple','generic'))[0].product_name,'Apple, raw');
});
test('explicit upgrade denial clears result immediately despite old pending cache write; then no cooldown',async()=>{
 const h=harness();await h.cache.setLocalCache('apple',[product()],'generic');let release;h.blockWrites(new Promise(r=>release=r));const old=h.cache.setLocalCache('apple',[product('generic',{product_name:'Old pending'})],'generic');h.reply(denied);const a=await h.searchFor('apple','generic',true);assert.deepEqual(a.live,[]);assert.deepEqual(a.outcomes,['update_required']);assert.equal(await h.cache.getLocalCache('apple','generic'),null);release();await old;await h.cache.setLocalCache('other',[product()],'generic');assert.deepEqual(plain(await h.cache.getLocalCache('apple','generic')),[]);h.reply(()=>ok([]));const b=await h.searchFor();assert.equal(b.saved,null);assert.deepEqual(b.live,[]);assert.equal(h.calls.length,2);
});
test('aborted query has no network or stale callbacks',async()=>{
 const h=harness();await h.cache.setLocalCache('apple',[product()],'generic');const c=new AbortController();c.abort();const r=await h.searchFor('apple','generic',false,c.signal);assert.equal(h.calls.length,0);assert.equal(r.saved,null);assert.deepEqual(r.outcomes,['aborted']);
});
test('valid cached data preserves a required label-review flag, never promotes it',async()=>{
 const h=harness(),p=product('generic',{requires_label_confirmation:true,_usda_mass_basis_v1:undefined});await h.cache.setLocalCache('apple',[p],'generic');const c=await h.cache.getLocalCache('apple','generic');assert.equal(c[0].requires_label_confirmation,true);assert.equal(c[0]._usda_mass_basis_v1,undefined);
});
for(const [screen,mapRef,qRef,setRows] of [['food-search','resultsMapRef','currentQueryRef','setResults'],['add-food','searchResultsMapRef','currentSearchQueryRef','setSearchResults']])test(screen+' real callbacks skip optional enrichment on saved, partial, failed and denied; fresh once; explicit retry forwards force',()=>{
 const source=fs.readFileSync(path.join(root,'app',screen+'.tsx'),'utf8');const ast=ts.createSourceFile('screen.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);const code={};function walk(n){if(ts.isVariableDeclaration(n)&&['performSearch',screen==='food-search'?'handleRetry':'handleRetrySearch'].includes(n.name.getText(ast)))code[n.name.getText(ast)]=n.initializer.arguments[0].getText(ast);ts.forEachChild(n,walk);}walk(ast);
 const calls=[],scheduled=[],flags={};let cb;
 const scope={AbortController,Map,console:{log(){},warn(){}},i18n:{language:'en'},t:x=>x,abortControllerRef:{current:null},searchAbortRef:{current:null},[mapRef]:{current:new Map()},[qRef]:{current:''},[setRows]:()=>{},setErrorMessage(){},setPartialSearch:v=>flags.partial=v,setSavedSearch:v=>flags.saved=v,setSearchError(){},setHasSearched(){},setIsSearching(){},searchQuery:'apple',searchCategory:'generic',hybridSearch:(q,c,s,cat,opt)=>{calls.push({q,s,cat,opt});cb=c;},mergeProducts:(m,rows)=>{for(const p of rows)m.set(p.code,p);return [...m.values()];},scheduleSearchPracticalPortion:(...args)=>scheduled.push(args)};
 vm.createContext(scope);const js=x=>ts.transpileModule(x,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;vm.runInContext(js('const performSearch='+code.performSearch+'; globalThis.performSearch=performSearch; globalThis.retry='+Object.entries(code).find(([k])=>k!=='performSearch')[1]),scope);
 for(const outcome of ['cache_only','live_partial','failed','update_required']){scope.performSearch('apple','generic');cb.onLocalCacheHit([product()]);assert.equal(flags.saved,true);if(outcome==='live_partial'){cb.onSupabaseHit([product()]);assert.equal(flags.saved,false);}cb.onComplete(outcome);assert.equal(scheduled.length,0);}
 scope.performSearch('apple','generic');cb.onSupabaseHit([product()]);cb.onComplete('live_complete');cb.onComplete('live_complete');assert.equal(scheduled.length,1);scope.retry();assert.equal(calls.at(-1).opt.forceRefresh,true);assert.equal(scheduled[0][1].aborted,true);
});
const uuid='12345678-1234-4234-8234-123456789abc';
const catalog=()=>product('generic',{_source:'supabase',_db_id:uuid,_usda_fdc_id:undefined,_portion_evidence:undefined,product_name:'Apple, raw',nutriments:{'energy-kcal_100g':52,'proteins_100g':0.3},serving_quantity:100});
const verified=expected=>({...expected,_usda_fdc_id:'123',_portion_evidence:product()._portion_evidence,serving_quantity:182});
test('optional authenticated serving evidence joins exact complete cached row without editing macros, default serving, or TTL',async()=>{
 const h=harness(),p=catalog(),v=verified(p);await h.cache.setLocalCache('apple',[p],'generic');h.advance(1000);await h.cache.cacheVerifiedSearchPortion('apple','generic',p,v,()=>true);const got=(await h.cache.getLocalCache('apple','generic'))[0];assert.deepEqual(plain(got._portion_evidence),v._portion_evidence);assert.equal(got._usda_fdc_id,'123');assert.equal(got.serving_quantity,100);assert.deepEqual(plain(got.nutriments),p.nutriments);h.advance(86399001);assert.equal(await h.cache.getLocalCache('apple','generic'),null);
});
test('late optional result cannot resurrect empty, reclassified, changed or owner-retired cached snapshot',async()=>{
 for(const scenario of ['empty','reclassified','changed','owner','identity','description']){
  const h=harness(),p=catalog(),v=verified(p);await h.cache.setLocalCache('apple',[p],'generic');
  if(scenario==='empty')await h.cache.setLocalCache('apple',[],'generic');
  if(scenario==='reclassified')await h.cache.setLocalCache('apple',[{...p,requires_label_confirmation:true}],'generic');
  if(scenario==='changed')await h.cache.setLocalCache('apple',[{...p,nutriments:{'energy-kcal_100g':70}}],'generic');
  if(scenario==='identity')v._db_id='wrong';if(scenario==='description')v._portion_evidence={...v._portion_evidence,foodDescription:'Pear'};
  await h.cache.cacheVerifiedSearchPortion('apple','generic',p,v,()=>scenario!=='owner');
  assert.ok((await h.cache.getLocalCache('apple','generic')).every(x=>!x._portion_evidence));
 }
});
test('unknown ranking version never enriches or persists old cache',async()=>{
 const h=harness();await h.cache.setLocalCache('apple',[product()],'generic');h.reply(()=>new Response(JSON.stringify({products:[product()],category:'generic',status:'complete',ranking_version:'new'})));const r=await h.searchFor();assert.deepEqual(r.outcomes,['live_unversioned']);await h.cache.setLocalCache('other',[product()],'generic');assert.deepEqual(plain(await h.cache.getLocalCache('apple','generic')),[]);
});
