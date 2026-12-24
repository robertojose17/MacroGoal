const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ts=require(process.env.BARCODE_RECOVERY_NODE_MODULES?process.env.BARCODE_RECOVERY_NODE_MODULES+'/typescript':'typescript');
const artifacts=process.env.NUTRITION_CLIENT_ARTIFACTS==='1',root=artifacts?__dirname:path.resolve(__dirname,'..');
const file=(artifact,repo)=>fs.readFileSync(path.join(root,artifacts?artifact:repo),'utf8');
const compile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function load(s,require,extra={}){const m={exports:{}};vm.runInNewContext(compile(s),{module:m,exports:m.exports,require,console,...extra});return m.exports;}
const portions=load(file('foodPortions.github-ff43e511.mjs','supabase/functions/_shared/foodPortions.mjs'),()=>{}),pref=load(file('preferredUsdaPortion.proposal.ts','utils/preferredUsdaPortion.ts'),()=>portions);
const safety={searchSelectionNeedsConfirmation:p=>!!p.requires_label_confirmation};
const serving=require('../utils/searchServing.ts');
const build=load(file('foodSearchUtils.practical-proposal.ts','utils/foodSearchUtils.ts'),n=>n.includes('portionLabel')?require('../utils/portionLabel.mjs'):n.includes('searchServing')?serving:n.includes('preferredUsda')?pref:n.includes('searchSelectionSafety')?safety:n.includes('openFoodFacts')?{normalizeUsdaProduct:p=>portions.applyUsdaPortion(p,p._portion_evidence),extractServingSize:p=>({grams:Number(p.serving_quantity)||100,displayText:p.serving_size||'100 g'}),extractNutritionPerServing:(p,g)=>({calories:p.nutriments['energy-kcal_100g']*g/100,protein:0,carbs:0,fat:0,fiber:0})}:n.includes('servingDisplay')?{formatFoodRowServing:s=>s}:{});
const id='0963bb3b-f75f-415e-ade5-49b7f5f16bdb';
const product={_db_id:id,product_name:'Bananas, raw',serving_quantity:100,serving_size:'118 g',nutriments:{'energy-kcal_100g':89}};
const evidence={foodItemId:id,fdcId:'173944',foodDescription:'Bananas, raw',portionEvidence:{version:1,provider:'usda',fdcId:'173944',foodDescription:'Bananas, raw',retrievedAt:'2026-11-08T00:00:00Z',portions:[{amount:1,grams:118,description:'medium (7" to 7-7/8" long)'}]}};
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
function harness(items=[product],authApi){let owner={userId:'a',epoch:'one'},current=true,resolve=async()=>evidence;const timers=new Map(),calls=[],updates=[];let rowsState=items.map(p=>build.buildResultItem(p,'supabase'));const rows=new Map(rowsState.map((x,i)=>[String(i),x])),controller=new AbortController();
 const api=load(file('searchPracticalPortions.late-result-fix.ts','utils/searchPracticalPortions.ts'),n=>n.includes('catalogUsdaPortions')?{resolveCatalogUsdaPortions:async (id,mode)=>{assert.equal(mode,'background');calls.push(id);return resolve(id);}}:n.includes('usdaSelectionPersistence')?(authApi||{selectedNutritionScope:async()=>owner,selectedNutritionScopeIsCurrent:o=>owner?.userId===o.userId&&owner.epoch===o.epoch}):n.includes('preferredUsda')?pref:n.includes('searchSelectionSafety')?safety:build,{setTimeout:(cb,ms)=>{assert.equal(ms,600);timers.set(cb,cb);return cb;},clearTimeout:cb=>timers.delete(cb)});
 return {rows,controller,calls,updates,owner:v=>owner=v,current:v=>current=v,resolve:v=>resolve=v,get state(){return rowsState},start:()=>api.scheduleSearchPracticalPortion(rows,controller.signal,()=>current,fn=>updates.push(fn)),settle:async()=>{for(const cb of [...timers.keys()]){timers.delete(cb);cb();}await flush();},apply:()=>{for(const fn of updates.splice(0))rowsState=fn(rowsState);}};
}
test('settled first generic row updates actual serving/product/macros, one request despite many rows',async()=>{const h=harness([product,{...product,_db_id:'other'}]);h.start();assert.equal(h.calls.length,0);await h.settle();h.apply();assert.equal(h.calls.length,1);assert.equal(h.state[0].product.serving_quantity,118);assert.match(h.state[0].servingText,/medium/);assert.equal(h.state[0].displayCalories,89*118/100);assert.equal(h.state[1].product.serving_quantity,100);});
test('query cancellation before settled timer makes no detail request',async()=>{const h=harness();h.start();h.controller.abort();await h.settle();assert.equal(h.calls.length,0);});
test('navigation/query cancellation and replaced same-id row reject late evidence',async()=>{for(const action of ['abort','replace','query']){const h=harness();let release;h.resolve(()=>new Promise(r=>release=r));h.start();await h.settle();if(action==='abort')h.controller.abort();if(action==='query')h.current(false);if(action==='replace')h.rows.set('0',{...h.rows.get('0')});release(evidence);await flush();h.apply();assert.equal(h.state[0].product.serving_quantity,100);}});
test('account flip rejects both pending evidence and already queued React updater',async()=>{for(const queued of [false,true]){const h=harness();let release;if(!queued)h.resolve(()=>new Promise(r=>release=r));h.start();await h.settle();h.owner({userId:'b',epoch:'two'});if(release)release(evidence);await flush();h.apply();assert.equal(h.state[0].product.serving_quantity,100);}});
test('correction, manual, branded, provisional and already practical rows require no request',async()=>{for(const patch of [{_serving_authority:'confirmed_correction'},{_manual_food_id:'x'},{brands:'Brand'},{requires_label_confirmation:true},{_usda_fdc_id:'173944',_portion_evidence:evidence.portionEvidence}]){const h=harness([{...product,...patch}]);h.start();await h.settle();assert.equal(h.calls.length,0);}});
test('mismatched exact ID/name and absent evidence never replace row',async()=>{for(const result of [null,{...evidence,foodItemId:'wrong'},{...evidence,foodDescription:'Apples'}, {...evidence,portionEvidence:null}]){const h=harness();h.resolve(async()=>result);h.start();await h.settle();h.apply();assert.equal(h.state[0].product.serving_quantity,100);}});
function callback(source){const ast=ts.createSourceFile('file.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let out;function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='performSearch')out=n.initializer.arguments[0].getText(ast);ts.forEachChild(n,visit);}visit(ast);return compile('globalThis.performSearch='+out);}
for(const [screen,mapRef,qref,setName]of [['food-search','resultsMapRef','currentQueryRef','setResults'],['add-food','searchResultsMapRef','currentSearchQueryRef','setSearchResults']])test('actual '+screen+' onComplete schedules once, not result callbacks; old query aborts',()=>{const scheduled=[];let callbacks;const ctx={console:{log(){},warn(){}},AbortController,Map,i18n:{language:'en'},t:x=>x,abortControllerRef:{current:null},searchAbortRef:{current:null},[mapRef]:{current:new Map()},[qref]:{current:''},[setName]:()=>{},setErrorMessage(){},setSavedSearch(){},setPartialSearch(){},setSearchError(){},setHasSearched(){},setIsSearching(){},hybridSearch:(q,c)=>callbacks=c,mergeProducts:()=>[],scheduleSearchPracticalPortion:(...args)=>scheduled.push(args)};vm.runInNewContext(callback(file(screen+'.search-practical-proposal.tsx','app/'+screen+'.tsx')),ctx);ctx.performSearch('banana');callbacks.onSupabaseHit([]);assert.equal(scheduled.length,0);callbacks.onComplete('live_complete');callbacks.onComplete('live_complete');assert.equal(scheduled.length,1);ctx.performSearch('apple');assert.equal(scheduled[0][1].aborted,true);});
test('first search skinless apple uses source medium161g rather than generic apple182g',async()=>{const p={...product,product_name:'Apples, raw, without skin',serving_size:'182 g',nutriments:{'energy-kcal_100g':48}};const e={...evidence,fdcId:'171689',foodDescription:p.product_name,portionEvidence:{...evidence.portionEvidence,fdcId:'171689',foodDescription:p.product_name,portions:[{amount:1,grams:161,description:'medium (3" dia)',sourcePortionId:'89199'}]}};const h=harness([p]);h.resolve(async()=>e);h.start();await h.settle();h.apply();assert.equal(h.state[0].product.serving_quantity,161);assert.match(h.state[0].servingText,/medium/);assert.equal(h.state[0].displayCalories,48*161/100);});

test('FIRST settled query updates list with actual auth coordinator while INITIAL_SESSION races',async()=>{
 const session={user:{id:'owner'},access_token:'fixture.'+Buffer.from(JSON.stringify({session_id:'22222222-2222-4222-8222-222222222222'})).toString('base64url')+'.fixture'};let listener,initialized=false;
 const supabase={auth:{onAuthStateChange(fn){listener=fn;return {data:{subscription:{unsubscribe(){}}}};},async getSession(){if(!initialized){initialized=true;await Promise.resolve();listener('INITIAL_SESSION',session);}return {data:{session},error:null};}}};
 const auth=load(file('usdaSelectionPersistence.initial-session-fix.ts','utils/usdaSelectionPersistence.ts'),n=>n.includes('supabase/client')?{supabase}:{exactFdcId:v=>v},{setTimeout,clearTimeout});
 const h=harness([product],auth);h.start();await h.settle();h.apply();assert.equal(h.calls.length,1);assert.equal(h.state[0].product.serving_quantity,118);assert.equal(h.state[0].displayCalories,89*118/100);assert.match(h.state[0].servingText,/medium/);
});

test('uncached Foundation egg first row requests exact UUID once and applies source50.3g not legacy50',async()=>{const name='Eggs, Grade A, Large, egg whole',p={...product,product_name:name,serving_quantity:50,serving_size:'50 g',_usda_fdc_id:'748967'};const h=harness([p]);h.resolve(async()=>({foodItemId:id,fdcId:'748967',foodDescription:name,portionEvidence:{version:1,provider:'usda',fdcId:'748967',foodDescription:name,retrievedAt:'2026-11-08T00:00:00Z',portions:[{amount:1,grams:50,description:'RACC'},{amount:1,grams:50.3,description:'egg, whole without shell'}]}}));h.start();await h.settle();h.apply();assert.deepEqual(h.calls,[id]);assert.equal(h.state[0].product.serving_quantity,50.3);assert.match(h.state[0].servingText,/egg, whole without shell/);});
test('banana row uses exact short118g label while source description, identity and macros stay intact',()=>{const description='medium (7" to 7-7/8" long)',p={...product,_usda_fdc_id:'173944',_portion_evidence:evidence.portionEvidence},before=JSON.stringify(p),row=build.buildResultItem(p,'supabase');assert.equal(row.servingText,'1 medium (118g)');assert.equal(row.product.serving_size,'1 '+description+' (118 g)');assert.equal(row.product._portion_evidence.portions[0].description,'medium (7" to 7-7/8" long)');assert.equal(row.product._usda_fdc_id,'173944');assert.equal(row.product.serving_quantity,118);assert.equal(row.displayCalories,89*118/100);assert.equal(JSON.stringify(p),before);});
test('row label shortens only dimensional size notes, retains English Spanish and meaningful qualifiers',()=>{for(const [input,expected]of [['medium (3" dia)','1 medium (161g)'],['mediana (7 pulgadas de largo)','1 mediana (161g)'],['large (8 inches long)','1 large (161g)'],['cup, chopped','1 cup, chopped (161g)'],['Banana, Peeled','1 Banana, Peeled (161g)'],['medium (peeled)','1 medium (peeled) (161g)'],['medium (3 inches, peeled)','1 medium (3 inches, peeled) (161g)'],['medium (3 cm, cooked)','1 medium (3 cm, cooked) (161g)'],['cup, packed','1 cup, packed (161g)']])assert.equal(build.practicalPortionRowText(input,161),expected);assert.equal(build.practicalPortionRowText('egg, whole without shell',50.3),'1 egg, whole without shell (50.3g)');});

test('search list displays serving size, not a repeated product title',()=>{
 assert.equal(build.practicalPortionRowText('medium banana (7 inches)',118,'Bananas, raw'),'1 medium (118g)');
 assert.equal(build.practicalPortionRowText('cup rice',158,'Rice, cooked'),'1 cup (158g)');
 assert.equal(build.practicalPortionRowText('cup rice, cooked',158,'Rice, cooked'),'1 cup, cooked (158g)');
 assert.equal(build.practicalPortionRowText('cup rice flour',152,'Rice, cooked'),'1 cup rice flour (152g)');
});

test('source restaurant dimensions are not a quantity multiplier and keep nutrition on measured grams',()=>{
 const name='SUBWAY, tuna sub on white bread with lettuce and tomato';
 const p={...product,_search_category:'restaurant',product_name:name,_usda_fdc_id:'170316',_portion_evidence:{
  ...evidence.portionEvidence,fdcId:'170316',foodDescription:name,portions:[
   {description:'6 inch sub',grams:237,amount:1},{description:'12 inch sub',grams:474,amount:1}]}};
 const preferred=pref.preferredUsdaPortion(p,'view');
 assert.equal(preferred.gramsPerUnit,237);
 assert.equal(preferred.gramsPerUnit*0.5,118.5);
 assert.deepEqual(Array.from(pref.selectableProductPracticalPortions(p),x=>x.grams/x.amount),[237,474]);
 const row=build.buildResultItem(p,'supabase');
 assert.equal(row.servingText,'1 × 6 inch sub (237g)');
 assert.equal(row.requiresQuantity,undefined);
 assert.equal(row.displayCalories,89*237/100);
});

test('verified choices survive without an automatic default, while bare reference servings do not',()=>{
 const p={...product,_search_category:'restaurant',_usda_fdc_id:'173944',_portion_evidence:{
  ...evidence.portionEvidence,portions:[{description:'6 nuggets',grams:92,amount:1},
   {description:'serving',grams:100,amount:1},{description:'2 slices',grams:56,amount:2}]}};
 assert.equal(pref.preferredUsdaPortion(p,'view'),null);
 assert.deepEqual(Array.from(pref.selectableProductPracticalPortions(p),x=>x.description),['6 nuggets']);
 assert.equal(build.buildResultItem(p,'supabase').requiresQuantity,true);
 assert.equal(pref.selectableProductPracticalPortions({...p,_usda_fdc_id:'999'}).length,0);
 const details=file('FoodDetailsLayout.tsx','components/FoodDetailsLayout.tsx');
 assert.match(details,/if \(sourceChoicesOnly\) options.length = 0;\s*const measuredChoices = sourceChoicesOnly \? selectableProductPracticalPortions\(product\) : readProductPracticalPortions\(product\);\s*options.unshift\(\.\.\.usdaPortionOptions\(measuredChoices/);
});
