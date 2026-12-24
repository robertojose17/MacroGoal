// Restored from build609 (4a1ca199f9a7ed6e8148047799d62e9e4d326eca).
// Tests execute actual checkout source. See follow-on provenance and port review.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ts = require(process.env.TYPESCRIPT_MODULE || 'typescript');
// Runtime inputs are always the current checkout, never archived build609 copies.
const root = path.resolve(__dirname, '..');
const shared = {
  '../_shared/catalogPortionBatch.mjs': require(path.join(root, 'supabase/functions/_shared/catalogPortionBatch.mjs')),
  '../_shared/searchNutritionCapture.mjs': require(path.join(root, 'supabase/functions/_shared/searchNutritionCapture.mjs')),
  '../_shared/searchHydration.mjs': require(path.join(root, 'supabase/functions/_shared/searchHydration.mjs')),
  '../_shared/nutritionProvider.mjs': require(path.join(root, 'supabase/functions/_shared/nutritionProvider.mjs')),
  '../_shared/portionCache.mjs': require(path.join(root, 'supabase/functions/_shared/portionCache.mjs')),
};
const plain = value => JSON.parse(JSON.stringify(value));
function load(file, mocks = {}, globals = {}) {
  const source = fs.readFileSync(path.join(root,file),'utf8');
  const output = ts.transpileModule(source,{ compilerOptions: { module: ts.ModuleKind.CommonJS,target: ts.ScriptTarget.ES2022,esModuleInterop: true } }).outputText;
  const exports = {};
  vm.runInNewContext(output,{ exports,module: { exports },require(id) {
    if (Object.hasOwn(mocks,id)) return mocks[id];
    throw new Error('Unexpected dependency: ' + id);
  },console: { log() {},info() {},warn() {},error() {} },setTimeout,clearTimeout,AbortController,Request,Response,URL,...globals },{ filename: file });
  return exports;
}
const core = load('supabase/functions/search-foods/searchCore.ts');
const category = load('supabase/functions/search-foods/searchCategory.ts');
const food = (name, extra = {}) => ({ product_name: name,brands: '',code: name,
  serving_size: '100 g',serving_quantity: '100',nutriments: { 'energy-kcal_100g': 100,'proteins_100g': 10,'carbohydrates_100g': 0,'fat_100g': 2 },...extra });
const raw = food('Chicken, breast, boneless, skinless, raw',{ _db_id: 'raw-chicken' });
const roasted = food('Chicken, broilers or fryers, breast, meat only, cooked, roasted');
const fried = food('Chicken, breast, fried');
const apple = food('Apples, raw, without skin');
const banana = food('Bananas, raw');
const pineapple = food('Pineapple, raw, all varieties');
for (const [query,product,expected] of [
  ['chicken breast',raw,true],['chicken breast raw',raw,true],['chicken breast cooked',roasted,true],
  ['chicken breast fried',fried,true],['chicken breast fried',raw,false],
  ['Tyson chicken breast',food('Chicken breast',{ brands: 'Tyson' }),true],
  ['Tyson chicken breast',raw,false],['apple',apple,true],['apple',pineapple,false],
  ['pineapple',pineapple,true],['banana',banana,true],['manzana',apple,true],
  ['manzana',food('Manzana roja'),true],['pechuga',raw,true],['pechuga de pollo',raw,true],
  ['pechuga',food('Pechuga de pollo cruda'),true],['piña',pineapple,true],
  ['special apple',food('Other display name',{ generic_name: 'Special apple' }),true],
  ['chicken breast',food('Alternate label',{ _db_row: { name: 'Chicken, breast' } }),true],
]) test('word matching: ' + query + ' / ' + product.product_name,() => assert.equal(core.matches(product,query),expected));

test('original language and normalized USDA intent are both retained',() => {
  assert.deepEqual(plain(core.queryVariants('Manzana')),['manzana','apple']);
  assert.deepEqual(plain(core.queryVariants('pechuga de pollo')),['pechuga de pollo','chicken breast']);
});
test('blank display names fall through and food-head identity rejects composites',() => {
  assert.equal(core.productName({ product_name: ' ',name: 'Bananas, raw' }),'Bananas, raw');
  for (const name of ['Muffins, apple','APPLEBEE’S, chili','Pineapple frozen novelty','Chicken, breast, stuffed','Bananas, powder']) {
    assert.equal(core.isBasic(food(name),name.includes('Chicken') ? 'chicken breast' : name.includes('Bananas') ? 'banana' : name.includes('Pineapple') ? 'pineapple' : 'apple'),false,name);
  }
  assert.equal(core.isBasic(raw,'chicken breast'),true);
  assert.equal(core.isBasic(fried,'chicken breast'),false);
  assert.equal(core.isBasic(food('Any alias',{ _db_row: { _search_basic: false } }),'any'),false);
});
test('negative or malformed core nutrition cannot satisfy the fast path',() => {
  assert.equal(core.hasNutrition(food('Chicken',{ nutriments: { 'energy-kcal_100g': 100,'carbohydrates_100g': -0.428 } })),false);
  assert.equal(core.hasNutrition(food('Chicken',{ nutriments: { 'energy-kcal_100g': 'NaN' } })),false);
});
function providers(db = [],usda = [],off = []) {
  const calls = [];
  return { calls,providers: Object.fromEntries(Object.entries({ db,usda,off }).map(([name,value]) => [name,async (query,signal) => { calls.push(name); return typeof value === 'function' ? value(query,signal) : value; }])) };
}
test('usable DB basics return without calling external providers',async () => {
  const p = providers([raw]); const result = await core.searchCatalog('chicken breast',30,p.providers);
  assert.deepEqual(p.calls,['db']); assert.equal(result.count,1); assert.equal(result.status,'complete');
});
test('30 branded or fried DB rows cannot truncate the plain USDA fallback',async () => {
  const db = Array.from({length:30},(_,i) => food('Chicken breast fried ' + i,{ brands: 'Brand ' + i,_db_id: 'db-' + i }));
  const p = providers(db,[raw]); const result = await core.searchCatalog('chicken breast',30,p.providers);
  assert.deepEqual(p.calls,['db','usda']); assert.equal(result.products[0].product_name,raw.product_name); assert.equal(result.count,30);
});
test('explicit brand and preparation intent can use DB directly',async () => {
  for (const [query,product] of [['Tyson chicken breast',food('Chicken breast',{brands:'Tyson'})],['chicken breast fried',fried]]) {
    const p = providers([product]); await core.searchCatalog(query,30,p.providers); assert.deepEqual(p.calls,['db']);
  }
});
test('OFF is never padding for short relevant results',async () => {
  const p = providers([], [apple],[food('Apple candy')]); await core.searchCatalog('apple',30,p.providers);
  assert.deepEqual(p.calls,['db','usda']);
});
test('OFF runs last only after both earlier sources lack usable matches',async () => {
  const p = providers([pineapple],[],[apple]); const r = await core.searchCatalog('apple',30,p.providers);
  assert.deepEqual(p.calls,['db','usda','off']); assert.equal(r.count,1);
});
test('whole provider operations time out even when their promise ignores abort',async () => {
  let signal; const p = providers((q,s) => {signal=s; return new Promise(() => {});},[],[apple]);
  const start = Date.now(); const r = await core.searchCatalog('apple',30,p.providers,{db:10,usda:10,off:10});
  assert.ok(Date.now()-start<500); assert.equal(signal.aborted,true); assert.equal(r.status,'partial'); assert.equal(r.count,1);
});
test('dedupe keeps preparation variants and explicit DB authority on shared FDC conflicts',() => {
  const db = food('Chicken raw',{_db_id:'db',_usda_fdc_id:'123',nutriments:{'energy-kcal_100g':106}});
  const usda = food('Chicken raw',{_source:'usda',_usda_fdc_id:'123',nutriments:{'energy-kcal_100g':999}});
  const r = core.mergeProducts([[db],[usda,roasted]],30);
  assert.equal(r.length,2); assert.equal(r[0]._db_id,'db'); assert.equal(r[0].nutriments['energy-kcal_100g'],106);
});
function edgeFixture(rows = [], options = {}) {
  const calls = []; let handler;
  const snapshots = rows.map(row => ({ id: row.id, protected: false, snapshot: {
    ...Object.fromEntries(shared['../_shared/searchHydration.mjs'].SEARCH_SNAPSHOT_FIELDS.map(key => [key, null])),
    ...row,
  } }));
  const api = load('supabase/functions/search-foods/index.ts',{
    ...shared, './searchCategory.ts':category,'jsr:@supabase/functions-js/edge-runtime.d.ts': {},'./searchCore.ts': { ...core, ...options.core },
    'jsr:@supabase/supabase-js@2': { createClient: () => ({ rpc(name,values) {
      calls.push({name,values});
      assert.ok(['search_food_catalog_v2','search_food_catalog_v3','read_food_search_snapshots_v1','read_usda_portions_v1','read_catalog_portion_sources_v1'].includes(name), name);
      const data = name === 'search_food_catalog_v3' ? rows.filter(row => category.catalogCategory(row) === values.p_category) : name === 'search_food_catalog_v2' ? rows : name === 'read_food_search_snapshots_v1' ? (options.noHydration ? [] : snapshots) : name === 'read_catalog_portion_sources_v1' ? [] : [];
      return {abortSignal:async () => ({data,error:null})};
    } }) },
  },{ Deno:{ env:{get:()=> 'fixture'},serve:value=>{handler=value;} },fetch:options.fetch || (async()=> {throw new Error('unexpected provider');}) });
  return {api,calls,get args(){return calls.find(call => call.name === 'search_food_catalog_v2');},run:body=>handler(new Request('https://fixture.invalid/search',{method:'POST',body:JSON.stringify(body)}))};
}
test('real Edge handler sends p_queries, preserves DB UUID/macros/serving and response contract',async () => {
  const row = { id:'0963bb3b-f75f-415e-ade5-49b7f5f16bdb',name:'Bananas, raw',product_name:'',brand:'',calories:89,protein:1.09,carbs:22.8,fat:0.33,fiber:2.6,macros_per:'100g',serving_size:118,serving_unit:'g',_search_basic:true };
  const f = edgeFixture([row]); const response = await f.run({query:'banana',limit:30}); const body = await response.json();
  assert.equal(response.status,200); assert.equal(f.args.name,'search_food_catalog_v2');
  assert.deepEqual(plain(f.args.values),{p_queries:['banana'],p_limit:30});
  assert.equal(body.count,1); assert.equal(body.products[0]._db_id,row.id);
  assert.equal(body.products[0].product_name,row.name); assert.equal(body.products[0].nutriments['energy-kcal_100g'],89);
  assert.equal(body.products[0].serving_size,'118 g'); assert.equal(body.ranking_version,'food-v2');
  assert.equal(body.status,'complete');
  assert.equal(Object.hasOwn(body.products[0],'_db_row'),false);
  assert.deepEqual(plain(f.calls.map(call => call.name)),['search_food_catalog_v2','read_food_search_snapshots_v1','read_catalog_portion_sources_v1']);
  assert.deepEqual(plain(f.calls[1].values),{p_food_ids:[row.id]});
  assert.deepEqual(plain(f.calls[2].values),{p_food_ids:[row.id]});
});
test('DB serving-based nutrition with explicit gram basis is normalized exactly once',() => {
  const f=edgeFixture(); const p=f.api.mapDbRowToOff({id:'serving',name:'Food',macros_per:'serving',serving_size:50,serving_unit:'g',calories:100,protein:5,carbs:10,fat:2},'food');
  assert.equal(p.nutriments['energy-kcal_100g'],200); assert.equal(p.nutriments.proteins_100g,10);
});
test('invalid request is rejected before catalog access',async () => {
  const f=edgeFixture(); assert.equal((await f.run({query:'a',limit:30})).status,400); assert.equal(f.args,undefined);
});
function clientFixture(fetcher,cache = null) {
  const writes=[];
  const api=load('utils/foodSearchHybrid.ts',{
    './foodSearchCache':{getLocalCache:async()=>cache,setLocalCache:async(q,p)=>writes.push([q,p])},
    '@/lib/supabase/client':{SUPABASE_PROJECT_URL:'https://fixture.invalid',supabasePublicKey:'fixture-public-key'},
  },{fetch:fetcher}); return {api,writes};
}
test('client timeout includes a stalled JSON body',async () => {
  const f=clientFixture(async()=>({ok:true,json:()=>new Promise(()=>{})}));
  const start=Date.now();
  await assert.rejects(f.api.fetchSearchResponse('apple',undefined,10),/SEARCH_TIMEOUT/);
  assert.ok(Date.now()-start<1000,'stalled JSON must respect the requested deadline');
});
test('already aborted client search makes no request',async () => {
  let requests=0;const f=clientFixture(async()=>{requests++;});const controller=new AbortController();controller.abort();
  await assert.rejects(f.api.fetchSearchResponse('apple',controller.signal),/SEARCH_ABORTED/);assert.equal(requests,0);
});
test('client distinguishes empty success, HTTP error and partial results',async () => {
  const empty=clientFixture(async()=>new Response(JSON.stringify({products:[],status:'complete',ranking_version:'food-v2'})));
  assert.deepEqual(plain(await empty.api.fetchSearchResponse('apple')),{products:[],partial:false,sourcesUnavailable:false,cacheable:true});
  const failed=clientFixture(async()=>new Response('{}',{status:503}));await assert.rejects(failed.api.fetchSearchResponse('apple'),/SEARCH_HTTP_503/);
  const sources=clientFixture(async()=>new Response(JSON.stringify({products:[],status:'partial'}),{status:503}));await assert.rejects(sources.api.fetchSearchResponse('apple'),/SEARCH_SOURCES_UNAVAILABLE/);
  const partial=clientFixture(async()=>new Response(JSON.stringify({products:[apple],status:'partial',ranking_version:'food-v2'})));
  assert.equal((await partial.api.fetchSearchResponse('apple')).cacheable,false);
});
test('hybrid search completes once, reports partial and does not cache it',async () => {
  const f=clientFixture(async()=>new Response(JSON.stringify({products:[apple],status:'partial',ranking_version:'food-v2'})));
  let completed=0,errors=0,hits=0;await f.api.hybridSearch('apple',{onComplete(){completed++;},onError(){errors++;},onSupabaseHit(){hits++;}});
  assert.equal(completed,1);assert.equal(errors,1);assert.equal(hits,1);assert.equal(f.writes.length,0);
});
test('review-aware cache does not read obsolete ranking namespaces',async () => {
  const keys=[]; const cache=load('utils/foodSearchCache.ts',{'@react-native-async-storage/async-storage':{getItem:async key=>{keys.push(key);return null;}}});
  assert.equal(await cache.getLocalCache('Apple'),null);assert.equal(keys[0],'@food_search_cache:v3-review:apple');
});

// Execute the actual screen callbacks with state/timer doubles, without mounting RN.
function screenHarness(file) {
  const source = fs.readFileSync(path.join(root,file), 'utf8');
  const tree = ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const inline = file.endsWith('add-food.tsx');
  const state = { results: [], error: null, searching: false, searched: false, query: '' };
  const calls = [];
  const timers = new Map();
  const practicalSchedules = [];
  let timerId = 0;
  const ref = () => ({ current: null });
  const abort = ref(), debounce = ref(), map = { current: new Map() };
  const setter = key => value => { state[key] = typeof value === 'function' ? value(state[key]) : value; };
  const context = {
    AbortController, Map, console: { log() {}, warn() {} }, t: key => key, i18n: {language:'en'},
    useCallback: fn => fn, useEffect: fn => fn(),
    setTimeout: fn => { const id = ++timerId; timers.set(id, fn); return id; },
    clearTimeout: id => timers.delete(id),
    hybridSearch: (query, callbacks, signal, category) => calls.push({ query, callbacks, signal, category }),
    scheduleSearchPracticalPortion: (...args) => practicalSchedules.push(args),
    mergeProducts: (target, products) => { for (const p of products) target.set(p.code, p); return [...target.values()]; },
    abortControllerRef: abort, searchAbortRef: abort,
    debounceTimerRef: debounce, searchDebounceRef: debounce,
    resultsMapRef: map, searchResultsMapRef: map,
    currentQueryRef: ref(), currentSearchQueryRef: ref(),
    setResults: setter('results'), setSearchResults: setter('results'),
    setSavedSearch: setter('saved'), setPartialSearch: setter('partial'), setErrorMessage: setter('error'), setSearchError: setter('error'),
    setIsSearching: setter('searching'), setHasSearched: setter('searched'),
    setSearchQuery: setter('query'), searchQuery: '',
    setSearchCategory: setter('category'), searchCategory: 'generic',
  };
  vm.createContext(context);
  function run(code) {
    vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  }
  // AST extraction runs the current callback bodies and does not depend on the
  // old useCallback dependency arrays, whitespace, comments or brace strings.
  function unique(predicate, description) {
    const nodes = [];
    function visit(node) { if (predicate(node)) nodes.push(node); ts.forEachChild(node,visit); }
    visit(tree);
    assert.equal(nodes.length,1,`${file}: expected one ${description}, got ${nodes.length}`);
    return nodes[0];
  }
  function callback(name) {
    const node = unique(node => ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name, name);
    assert.ok(node.initializer && ts.isCallExpression(node.initializer) && node.initializer.expression.getText(tree) === 'useCallback', name);
    run(`const ${node.getText(tree)}; this.${name} = ${name};`);
  }
  callback('performSearch');
  callback('handleSearchCategory');
  let change, afterCategory = () => {};
  if (inline) {
    callback('handleSearchChange');
    change = text => { context.handleSearchChange(text); context.searchQuery = text; };
  } else {
    const input = unique(node => ts.isJsxAttribute(node) && node.name.getText(tree) === 'onChangeText'
      && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression
      && ts.isArrowFunction(node.initializer.expression)
      && node.initializer.expression.getText(tree).includes('abortControllerRef'), 'search input callback');
    run(`this.changeInput = ${input.initializer.expression.getText(tree)};`);
    const effect = unique(node => ts.isCallExpression(node) && node.expression.getText(tree) === 'useEffect'
      && node.arguments.length === 2 && ts.isArrayLiteralExpression(node.arguments[1])
      && node.arguments[1].elements.map(element => element.getText(tree)).join(',') === 'searchQuery,searchCategory,performSearch'
      && node.arguments[0].getText(tree).includes('debounceTimerRef'), 'search debounce effect');
    change = text => { context.changeInput(text); context.searchQuery = text; run(effect.getText(tree)); };
    afterCategory = () => run(effect.getText(tree));
  }
  return { state, calls, change, practicalSchedules, start: query => context.performSearch(query,context.searchCategory),
    changeCategory(category) { context.handleSearchCategory(category); context.searchCategory = category; afterCategory(); },
    flush() { const pending = [...timers.values()]; timers.clear(); pending.forEach(fn => fn()); } };
}
for (const file of ['app/food-search.tsx', 'app/add-food.tsx']) {
  test(file + ': A cannot emit beneath B before debounce', () => {
    const h = screenHarness(file); h.start('apple'); const a = h.calls[0];
    h.change('banana'); assert.equal(a.signal.aborted, true);
    a.callbacks.onSupabaseHit([food('old apple')]); a.callbacks.onComplete();
    assert.equal(h.state.results.length, 0); assert.equal(h.state.searching, true);
    assert.equal(h.calls.length, 1); h.flush(); assert.equal(h.calls[1].query, 'banana');
  });
  test(file + ': default generic; category toggles re-use query and discard stale responses', () => {
    const h=screenHarness(file);h.change('pancakes');h.flush();
    const old=h.calls[0];assert.equal(old.category,'generic');
    h.changeCategory('barcode');h.flush();
    assert.equal(old.signal.aborted,true);
    assert.equal(h.calls[1].category,'barcode');assert.equal(h.calls[1].query,'pancakes');
    old.callbacks.onSupabaseHit([food('stale generic')]);assert.equal(h.state.results.length,0);
    h.changeCategory('restaurant');h.flush();assert.equal(h.calls[1].signal.aborted,true);
    assert.equal(h.calls[2].category,'restaurant');assert.equal(h.calls[2].query,'pancakes');
  });
  test(file + ': one character aborts and resets', () => {
    const h = screenHarness(file); h.start('apple'); const a = h.calls[0];
    a.callbacks.onLocalCacheHit([food('cached apple')]); h.change('b');
    a.callbacks.onSupabaseHit([food('late apple')]); a.callbacks.onComplete(); h.flush();
    assert.equal(a.signal.aborted, true); assert.equal(h.state.results.length, 0);
    assert.equal(h.state.searching, false); assert.equal(h.state.searched, false); assert.equal(h.calls.length, 1);
  });
  test(file + ': authoritative changed and empty results replace cache', () => {
    const h = screenHarness(file); h.start('apple'); const cb = h.calls[0].callbacks;
    cb.onLocalCacheHit([food('cached')]); cb.onSupabaseHit([food('fresh')]);
    assert.deepEqual(plain(h.state.results).map(p => p.product_name), ['fresh']);
    cb.onSupabaseHit([]); cb.onComplete('live_complete'); cb.onComplete('live_complete'); assert.equal(h.state.results.length, 0);
    assert.equal(h.practicalSchedules.length,1); assert.equal(h.practicalSchedules[0][1],h.calls[0].signal);
    assert.equal(h.state.error, null); assert.equal(h.state.searching, false);
  });
  test(file + ': completion preserves connection failure', () => {
    const h = screenHarness(file); h.start('apple'); const cb = h.calls[0].callbacks;
    cb.onError('supabase', new Error('SEARCH_UNAVAILABLE')); cb.onComplete('failed');
    assert.ok(h.state.error); assert.equal(h.state.searching, false);
  });
}


test('generic food words inside a brand do not suppress USDA basic fallback', async () => {
  const p = providers([food('Chicken breast strips', {brands:'Chicken Kitchen'})], [raw]);
  const result = await core.searchCatalog('chicken breast',30,p.providers);
  assert.deepEqual(p.calls,['db','usda']);
  assert.equal(result.products[0].product_name,raw.product_name);
});
test('bounded typo retains original and corrected food intent', () => {
  assert.deepEqual(plain(core.queryVariants('chiken breast')),['chiken breast','chicken breast']);
  assert.equal(core.matches(raw,'chiken breast'),true);
});
test('provider diagnostic never exposes query or raw error text', async () => {
  const logs=[];
  const isolated=load('supabase/functions/search-foods/searchCore.ts',{}, {console:{warn:(...args)=>logs.push(args)}});
  const p=providers(()=>{throw new Error('secret raw failure');},[raw]);
  const result=await isolated.searchCatalog('chicken breast',30,p.providers);
  assert.equal(result.status,'partial');
  assert.equal(logs[0][1].stage,'db'); assert.equal(logs[0][1].code,'PROVIDER_FAILURE');
  assert.equal(logs[0][1].deadline_ms,1800);
  assert.ok(Number.isFinite(logs[0][1].elapsed_ms));
  assert.ok(!JSON.stringify(logs).includes('secret')); assert.ok(!JSON.stringify(logs).includes('chicken'));
});


test('unrequested meat substitutes cannot outrank actual chicken despite SQL basic hint', async () => {
  const substitute=food('Chicken, meatless',{_db_row:{_search_basic:true}});
  const real=food('Chicken, breast, raw',{_db_row:{_search_basic:true}});
  const p=providers([substitute,real]);
  const r=await core.searchCatalog('chicken',30,p.providers);
  assert.equal(r.products[0].product_name,real.product_name);
  assert.equal(core.isBasic(substitute,'chicken'),false);
  assert.equal(core.matches(substitute,'chicken meatless'),true);
  assert.equal(core.isBasic(substitute,'chicken meatless'),true);
});
test('full catalog response after old 1200ms deadline succeeds within total client budget', async () => {
  const rows=Array.from({length:30},(_,i)=>food('Chicken breast, raw '+i,{code:String(i),_db_row:{_search_basic:true}}));
  const p=providers(()=>new Promise(resolve=>setTimeout(()=>resolve(rows),1300)));
  const start=Date.now();const r=await core.searchCatalog('chicken breast',30,p.providers);
  assert.equal(r.providers.db,'ok');assert.equal(r.status,'complete');assert.equal(r.count,30);
  assert.deepEqual(p.calls,['db']);assert.ok(Date.now()-start<5000);
});

for (const [query,variant,basic] of [
 ['eggs','Eggs, Grade A, Large, egg yolk','Eggs, Grade A, Large, egg whole'],
 ['tuna','Fish, tuna salad','Fish, tuna, fresh, bluefin, raw'],
 ['salmon','Salmon, canned','Salmon, raw'],
 ['whey','Whey, acid, fluid','Whey protein isolate'],
]) test('unrequested variant follows requested basic: '+query, async()=>{
 const p=providers([food(variant),food(basic)]);
 const r=await core.searchCatalog(query,30,p.providers);
 assert.equal(r.products[0].product_name,basic);
 assert.equal(core.intentPenalty(food(variant),query),1);
 assert.equal(core.intentPenalty(food(variant),variant),0);
});

test('common Spanish foods preserve original and translated intent without guessing platano',()=>{
 for(const [q,english] of [['arroz','rice'],['avena','oats'],['huevos','eggs'],['claras','egg whites'],['atún','tuna'],['salmón','salmon'],['carne molida','ground beef'],['papa','potato'],['yogur griego','greek yogurt'],['proteína en polvo','protein powder']]) {
  assert.ok(core.queryVariants(q).includes(q)); assert.ok(core.queryVariants(q).includes(english),q);
 }
 assert.equal(core.normalizeQuery('plátano'),'platano');
});

test('generic fish outranks derived oil while explicit oils and supplements remain selectable',async()=>{
 const oil=food('Fish oil, salmon');const fish=food('Fish, salmon, chum, raw');
 const p=providers([oil,fish]);const r=await core.searchCatalog('salmon',30,p.providers);
 assert.equal(r.products[0].product_name,fish.product_name);
 assert.equal(core.intentPenalty(oil,'salmon'),1);
 assert.equal(core.intentPenalty(oil,'salmon oil'),0);
 assert.equal(core.matches(oil,'salmon oil'),true);
 assert.equal(core.intentPenalty(food('Fish oil capsules'),'fish'),1);
 assert.equal(core.intentPenalty(food('Fish oil capsules'),'fish oil capsules'),0);
 assert.equal(core.intentPenalty(food('Olive oil'),'olive oil'),0);
 assert.equal(core.matches(food('Olive oil'),'olive oil'),true);
});

test('general descriptor policy applies to new identities and respects explicit variants',async()=>{
 for(const identity of ['millet','barley','sorghum']) {
  const basic=food(identity+', raw');const derived=food(identity+' powder');
  const p=providers([derived,basic]);const r=await core.searchCatalog(identity,30,p.providers);
  assert.equal(r.products[0].product_name,basic.product_name);
  assert.equal(core.intentPenalty(derived,identity+' powder'),0);
 }
 assert.equal(core.intentPenalty(food('Yogurt, plain'),'yogurt'),0);
 assert.equal(core.intentPenalty(food('Protein powder'),'protein powder'),0);
});
// The build609 SQL-only tests are not applicable to this test-only overlay.
// See README.md for the exact exclusions and outstanding SQL validation limit.

test('taxonomy head may introduce identity but composite ingredient may not',()=>{
 assert.equal(core.isBasic(food('Fish, salmon, raw'),'salmon'),true);
 assert.equal(core.isBasic(food('Muffins, apple'),'apple'),false);
});
test('held-out category identity smoke without category-specific rules',async()=>{
 for(const [query,name] of [['lentils','Lentils, raw'],['cheddar','Cheddar cheese'],['milk','Milk, whole'],['almonds','Almonds, raw'],['arepa','Arepa']]) {
  const item=food(name);const before=JSON.stringify(item);
  const p=providers([item]);const result=await core.searchCatalog(query,30,p.providers);
  assert.equal(result.products[0].product_name,name,query);
  assert.equal(JSON.stringify(item),before);
 }
});


test('generic unbranded category matches precede brands without food-name exceptions',async()=>{
 for(const [query,name,brandName,brand] of [['cheddar','Cheese, cheddar','Cheddar','Example'],['almonds','Nuts, almonds','Almond Breeze Calcio','Blue Diamond Almonds'],['flatbread','Restaurant, Regional, flatbread','Flatbread','Example']]) {
  const plainFood=food(name,{_db_id:'plain-'+query});const branded=food(brandName,{brands:brand});
  const original=JSON.stringify(plainFood);const p=providers([branded,plainFood]);
  const result=await core.searchCatalog(query,30,p.providers);
  assert.equal(result.products[0]._db_id,plainFood._db_id,query);
  assert.equal(JSON.stringify(plainFood),original);
 }
 assert.equal(core.intentPenalty(food('Restaurant, Regional, flatbread'),'flatbread'),0);
});
test('explicit brand remains preferred and a food word inside a brand is not brand intent',()=>{
 const p=food('Cheddar',{brands:'Example'});
 assert.equal(core.brandPenalty(p,'Example cheddar'),0);
 assert.equal(core.brandPenalty(p,'cheddar'),1);
 assert.equal(core.brandPenalty(food('Milk',{brands:'Milk Kitchen'}),'milk'),1);
 assert.equal(core.brandPenalty(food('Almond Breeze Calcio',{brands:'Blue Diamond Almonds'}),'almonds'),1);
 assert.equal(core.matches(p,'Example cheddar'),true);
 assert.equal(core.matches(food('Cheese, cheddar'),'Example cheddar'),false);
});
test('real provider HTTP rejection records only bounded status and retains partial contract',async()=>{
 const logs=[];let calls=0;
 const isolated=load('supabase/functions/search-foods/searchCore.ts',{}, {console:{warn:(...args)=>logs.push(args)}});
 const f = edgeFixture([{id:'0963bb3b-f75f-415e-ade5-49b7f5f16bdb',name:'Cheddar',brand:'Example',calories:100,protein:10,carbs:1,fat:2,macros_per:'100g',serving_size:100,serving_unit:'g'}], {
  core: isolated,
  fetch: async()=>{calls++;return new Response('secret provider body',{status:429});},
 });
 const response=await f.run({query:'cheddar',limit:30});
 const body=await response.json();assert.equal(response.status,200);assert.equal(body.status,'partial');
 assert.equal(body.providers.usda,'unavailable');assert.equal(calls,1);
 assert.equal(logs[0][1].stage,'usda');assert.equal(logs[0][1].code,'USDA_UNAVAILABLE');assert.equal(logs[0][1].http_status,429);
 assert.ok(!JSON.stringify(logs).includes('secret'));assert.ok(!JSON.stringify(logs).includes('cheddar'));
});


// Additional direct checks close gaps left by relying only on searchCatalog.
test('rankProducts applies intent, basic and brand tiers without mutating input', () => {
  const branded = food('Chicken breast', {brands:'Example',code:'brand'});
  const basic = food('Chicken breast', {code:'basic'});
  const variant = food('Chicken breast fried', {code:'variant'});
  const input = [variant,branded,basic]; const before = JSON.stringify(input);
  assert.deepEqual(plain(core.rankProducts(input,'chicken breast')).map(p=>p.code),['basic','brand','variant']);
  assert.equal(JSON.stringify(input),before);
  assert.equal(core.rankProducts([variant,basic],'chicken breast fried')[0].code,'variant');
});
test('rankProducts has deterministic exact-name, length, label and identity tie breakers', () => {
  const rows = [food('Banana zed',{code:'z'}),food('Banana abc',{code:'b'}),food('Banana abc',{code:'a'}),food('Banana',{code:'exact'})];
  assert.deepEqual(plain(core.rankProducts(rows,'banana')).map(p=>p.code),['exact','a','b','z']);
  assert.deepEqual(plain(core.rankProducts([...rows].reverse(),'banana')).map(p=>p.code),['exact','a','b','z']);
});
test('USDA fallback ranking honors generic-first order before final truncation', async () => {
  const p=providers([], [food('Chicken breast fried'),food('Chicken breast',{brands:'Example'}),raw]);
  const r=await core.searchCatalog('chicken breast',1,p.providers);
  assert.equal(r.products[0],raw); assert.equal(r.count,1); assert.deepEqual(p.calls,['db','usda']);
});
test('current review-only rows retain identity and suppress replacement fallback', async () => {
  const one={product_name:'Cheddar',brands:'Example',_db_id:'first',code:'first',requires_label_confirmation:true};
  const two={...one,_db_id:'second',code:'second'};
  const p=providers([one,two]);p.providers.skipFallback=()=>true;
  const r=await core.searchCatalog('cheddar',30,p.providers);
  assert.deepEqual(p.calls,['db']); assert.equal(r.count,2);
  assert.deepEqual(plain(r.products.map(p=>p._db_id)),['first','second']);
  assert.ok(r.products.every(p=>p.requires_label_confirmation===true && p.nutriments===undefined));
});
test('real Edge handler sends original Spanish and normalized English query variants', async () => {
  const f=edgeFixture([{id:'0963bb3b-f75f-415e-ade5-49b7f5f16bdb',name:'Apples, raw',calories:52,protein:0.3,carbs:14,fat:0.2,macros_per:'100g',serving_size:100,serving_unit:'g'}]);
  const response=await f.run({query:'Manzana',limit:5}); const body=await response.json();
  assert.equal(response.status,200); assert.equal(body.status,'complete'); assert.equal(body.count,1);
  assert.deepEqual(plain(f.args.values),{p_queries:['manzana','apple'],p_limit:5});
});
test('malformed, overlong and out-of-range search requests never access the catalog', async () => {
  const f=edgeFixture();
  for (const body of [null,{}, {query:5}, {query:'apple',limit:0}, {query:'apple',limit:101}, {query:'apple',limit:1.5}, {query:'x'.repeat(161)}, {query:Array.from({length:13},(_,i)=>'word'+i).join(' ')}]) {
    assert.equal((await f.run(body)).status,400,JSON.stringify(body));
  }
  assert.equal(f.calls.length,0);
});
test('client external abort cancels a non-cooperative stalled body immediately', async () => {
  let requestSignal;let decoding;
  const started=new Promise(resolve=>{decoding=resolve;});
  const f=clientFixture(async(_url,init)=>{requestSignal=init.signal;return {ok:true,json:()=>{decoding();return new Promise(()=>{});}};});
  const controller=new AbortController();const pending=f.api.fetchSearchResponse('apple',controller.signal,1000);
  await started;controller.abort();await assert.rejects(pending,/SEARCH_ABORTED/);assert.equal(requestSignal.aborted,true);
});
test('hybrid abort during cache read suppresses stale callbacks and request', async () => {
  let requests=0;let release;
  const f=clientFixture(async()=>{requests++;},new Promise(resolve=>{release=resolve;}));
  const seen=[];const controller=new AbortController();
  const pending=f.api.hybridSearch('apple',{onLocalCacheHit(){seen.push('cache');},onSupabaseHit(){seen.push('server');},onError(){seen.push('error');},onComplete(){seen.push('complete');}},controller.signal);
  controller.abort();release([apple]);await pending;
  assert.deepEqual(seen,['complete']); assert.equal(requests,0); assert.equal(f.writes.length,0);
});
test('invalid or absent ranking metadata cannot make client results cacheable', async () => {
  for(const body of [{products:[apple],status:'complete'}, {products:[apple],status:'complete',ranking_version:'food-v1'}]) {
    const f=clientFixture(async()=>new Response(JSON.stringify(body)));
    assert.equal((await f.api.fetchSearchResponse('apple')).cacheable,false);
  }
  for(const body of [null,{}, {products:null}]) {
    const f=clientFixture(async()=>new Response(JSON.stringify(body)));
    await assert.rejects(f.api.fetchSearchResponse('apple'),/SEARCH_INVALID_RESPONSE/);
  }
  const unavailable=clientFixture(async()=>new Response(JSON.stringify({products:[],status:'partial',ranking_version:'food-v2'})));
  await assert.rejects(unavailable.api.fetchSearchResponse('apple'),/SEARCH_UNAVAILABLE/);
});
test('sanitized provider diagnostics reject out-of-range status and unbounded messages', async () => {
  const logs=[];const isolated=load('supabase/functions/search-foods/searchCore.ts',{}, {console:{warn:(...args)=>logs.push(args)}});
  const p=providers(()=>{throw new isolated.ProviderHttpError('raw secret token and query',999);},[apple]);
  const result=await isolated.searchCatalog('apple',30,p.providers);
  assert.equal(result.status,'partial');assert.equal(logs.length,1);
  assert.equal(logs[0][1].code,'PROVIDER_FAILURE');assert.equal(logs[0][1].http_status,undefined);
  assert.ok(!JSON.stringify(logs).includes('secret')); assert.ok(!JSON.stringify(logs).includes('apple'));
});



test('translated food names preserve original query and specific intent', () => {
  assert.deepEqual(plain(core.queryVariants('Pan keto hawaiano')), ['pan keto hawaiano', 'keto bread hawaiian']);
  assert.deepEqual(plain(core.queryVariants('panqueques')), ['panqueques', 'pancake']);
  assert.equal(core.normalizeQuery('Lewis keto pan hawaiano'), 'lewis keto bread hawaiian');
  assert.equal(core.normalizeQuery('pan fried salmon'), 'pan fried salmon');
  assert.equal(core.openFoodFactsQuery('pechuga de pollo'), 'pechuga de pollo');
  assert.equal(core.openFoodFactsQuery('Pan keto hawaiano'), 'keto bread hawaiian');
});
test('plain keto loaf and keto pancake cannot satisfy Hawaiian bread identity', async () => {
  const hawaiian = food('Healthy Life Hawaiian Keto Bread',{brands:'Lewis'});
  const keto = food('Keto Bread',{brands:'Lewis'});
  const pancake = food('Keto Pancake',{brands:'Lewis'});
  assert.equal(core.matches(keto,'pan keto hawaiano'), false);
  assert.equal(core.matches(pancake,'pan keto'), false);
  assert.equal(core.matches(hawaiian,'pan keto hawaiano'), true);
  const p = providers([hawaiian,keto,pancake]);
  const r = await core.searchCatalog('pan keto hawaiano',30,p.providers);
  assert.deepEqual(p.calls,['db']);
  assert.equal(r.products[0].product_name,hawaiian.product_name);
});
test('real handler sends translated query to OFF when earlier providers have no relevant results', async () => {
  const requests=[];
  const f=edgeFixture([], {fetch:async url=>{
    requests.push(new URL(url));
    return new Response(JSON.stringify(requests.length===1 ? {foods:[]} : {products:[]}));
  }});
  const r=await f.run({query:'pan keto hawaiano',limit:30,review_capability:'label_confirmation_v1'});
  assert.equal(r.status,200);
  assert.deepEqual(plain(f.args.values.p_queries),['pan keto hawaiano','keto bread hawaiian']);
  assert.equal(requests[0].searchParams.get('query'),'keto bread hawaiian');
  assert.equal(requests[1].searchParams.get('search_terms'),'keto bread hawaiian');
  assert.match(r.headers.get('server-timing'),/^search;dur=\d+$/);
});

test('catalog lanes distinguish source evidence, never a brand name alone or an FDC surrogate',()=>{
 const fdc=(name,barcode=null)=>({name,barcode,source:'usda',usda_fdc_id:'170721'});
 assert.equal(category.catalogCategory(fdc('Pancakes, plain','170721')),'generic');
 assert.equal(category.catalogCategory(fdc('McDONALD’S, french fries','170721')),'restaurant');
 assert.equal(category.catalogCategory(fdc('Oil, restaurant-prepared')),'restaurant');
 assert.equal(category.catalogCategory({name:'IHOP, syrup',brand:'IHOP',barcode:'024126018312',source:'openfoodfacts'}),'barcode');
 assert.equal(category.catalogCategory({name:'IHOP syrup',brand:'IHOP',barcode:'024126018313',source:'openfoodfacts'}),undefined);
 assert.equal(category.catalogCategory({name:'Bread',barcode:'000000000000',source:'openfoodfacts'}),undefined);
 assert.equal(category.catalogCategory({name:'Bread',barcode:'024126018312',source:'usda',usda_fdc_id:'024126018312'}),'generic');
 assert.equal(category.usdaCategory({dataType:'Branded',description:'IHOP, pancakes',gtinUpc:'024126018312'}),'barcode');
 assert.equal(category.usdaCategory({dataType:'Branded',description:'IHOP, pancakes',gtinUpc:'x'}),undefined);
 assert.equal(category.usdaCategory({dataType:'Survey (FNDDS)',description:'Fast Foods, pancakes',fdcId:123}),'restaurant');
});

const plainPancakes = {id:'0963bb3b-f75f-415e-ade5-49b7f5f16bdb',name:'Pancakes',source:'usda',usda_fdc_id:'123',
 calories:89,protein:1,carbs:20,fat:1,macros_per:'100g',serving_size:118,serving_unit:'g'};
const packagedPancakes = {...plainPancakes,id:'f05bddbc-e0a3-4933-b380-a8c3092f838f',name:'Pancakes',brand:'Fixture brand',source:'openfoodfacts',usda_fdc_id:null,barcode:'024126018312'};
const restaurantPancakes = {...plainPancakes,id:'c3b1a1df-5f84-49ef-bdec-5752e44067df',name:'IHOP, Pancakes',usda_fdc_id:'124'};
const coreNutrients = [{nutrientId:1008,unitName:'kcal',value:52},{nutrientId:1003,unitName:'g',value:0.3},{nutrientId:1004,unitName:'g',value:0.2},{nutrientId:1005,unitName:'g',value:14}];

for (const [scope,row] of [['generic',plainPancakes],['barcode',packagedPancakes],['restaurant',restaurantPancakes]]) {
 test('category is sent to ranking before limit and isolated in response: '+scope,async()=>{
  const fixture=edgeFixture([plainPancakes,packagedPancakes,restaurantPancakes], {fetch:async()=>Response.json({foods:[]})});
  const response=await fixture.run({query:'pancakes',category:scope,limit:1,review_capability:'label_confirmation_v1'});
  const body=await response.json(); const call=fixture.calls.find(c=>c.name==='search_food_catalog_v3');
  assert.deepEqual(plain(call.values),{p_queries:['pancakes'],p_limit:1,p_category:scope});
  assert.equal(response.status,200);
  assert.equal(body.category,scope); assert.equal(body.count,1);
  assert.equal(body.products[0]._db_id,row.id); assert.equal(body.products[0]._search_category,scope);
 });
}
test('verified barcode text match uses the correct lane and does not call extra providers',async()=>{
 const f=edgeFixture([packagedPancakes]);
 const response=await f.run({query:'024126018312',category:'barcode',review_capability:'label_confirmation_v1'});
 const body=await response.json();assert.equal(body.count,1);
 assert.equal(body.providers.usda,'skipped');assert.equal(body.providers.off,'skipped');
});
test('barcode scope gets USDA Branded and returns only complete products with checked GTIN',async()=>{
 const calls=[];
 const valid={fdcId:123,description:'Pancakes',dataType:'Branded',brandName:'Brand',gtinUpc:'024126018312',servingSize:30,servingSizeUnit:'g',foodNutrients:coreNutrients};
 const f=edgeFixture([], {fetch:async (url,opts)=>{calls.push({url,opts});return Response.json({foods:[valid,{...valid,fdcId:124,gtinUpc:'024126018313'},{...valid,fdcId:125,foodNutrients:coreNutrients.slice(1)}]})}});
 const body=await (await f.run({query:'pancakes',category:'barcode',review_capability:'label_confirmation_v1'})).json();
 assert.deepEqual(JSON.parse(calls[0].opts.body).dataType,['Branded']);
 assert.equal(calls[0].opts.method,'POST');
 assert.equal(body.count,1);assert.equal(body.products[0].code,'123');
 assert.equal(body.products[0]._search_gtin,'024126018312');
 assert.equal(body.products[0].serving_size,'100 g');
});
test('restaurant lane does not substitute generic foods or call Open Food Facts',async()=>{
 const calls=[];
 const f=edgeFixture([], {fetch:async (url,opts)=>{calls.push({url,opts});return Response.json({foods:[{fdcId:123,description:'Pancakes',dataType:'Foundation',foodNutrients:coreNutrients}]})}});
 const body=await(await f.run({query:'pancakes',category:'restaurant'})).json();
 assert.equal(calls.length,1);assert.equal(body.count,0);assert.equal(body.status,'complete');assert.equal(body.providers.off,'skipped');
});
test('invalid category is rejected before any catalog call; old requests still use v2',async()=>{
 const f=edgeFixture([plainPancakes]);
 assert.equal((await f.run({query:'pancakes',category:'all'})).status,400);assert.equal(f.calls.length,0);
 const body=await(await f.run({query:'pancakes'})).json();
 assert.equal(f.calls[0].name,'search_food_catalog_v2');assert.equal(body.category,undefined);
});
test('valid UPC and zero-padded GTIN dedupe without changing the FDC display identifier',()=>{
 const db=food('Pancakes',{_search_gtin:'024126018312',_db_id:'db'});
 const external=food('Pancake mix',{code:'123',_search_gtin:'00024126018312',_usda_fdc_id:'123'});
 assert.deepEqual(plain(core.mergeProducts([[db],[external]],30)),[db]);
});

test('categorical client rejects old server and mismatched results rather than silently mislabeling them',async()=>{
 const fixtures=[{products:[],status:'complete'},{category:'generic',products:[{_search_category:'barcode'}],status:'complete'}];
 for(const body of fixtures) {
  const f=clientFixture(async()=>Response.json(body));
  await assert.rejects(f.api.fetchSearchResponse('pancakes',undefined,1000,'generic'),/SEARCH_INVALID_RESPONSE/);
 }
 const f=clientFixture(async(url,opts)=>{
  assert.equal(JSON.parse(opts.body).category,'barcode');
  return Response.json({category:'barcode',products:[{_search_category:'barcode'}],status:'complete',ranking_version:'food-v2'});
 });
 assert.equal((await f.api.fetchSearchResponse('pancakes',undefined,1000,'barcode')).cacheable,true);
});

test('direct USDA response preserves nutrients on a proven mass basis and sends volume for review',async()=>{
 let unit='g';
 const f=edgeFixture([], {fetch:async()=>Response.json({foods:[{
  fdcId:123,description:'Pancakes',dataType:'Branded',brandName:'Brand',gtinUpc:'024126018312',
  servingSize:30,servingSizeUnit:unit,foodNutrients:[...coreNutrients,
   {nutrientId:1162,unitName:'MG',value:8},{nutrientId:1114,unitName:'UG',value:2},
   {nutrientId:1093,unitName:'MG',value:0},{nutrientId:1258,unitName:'G',value:1.5}],
 }]})});
 const response=await f.run({query:'024126018312',limit:10,category:'barcode'});
 assert.equal(response.status,200);
 const body=await response.json();
 assert.equal(body.products.length,1);
 const p=body.products[0];
 assert.equal(p.serving_size,'100 g');
 assert.equal(p._usda_mass_basis_v1,'100g');
 assert.equal(p.nutriments['vitamin-c_100g'],.008);
 assert.equal(p.nutriments['vitamin-d_100g'],.000002);
 assert.equal(p.nutriments['sodium_100g'],0);
 assert.equal(p.nutriments['saturated-fat_100g'],1.5);
 unit='mL';
 const volume=await f.run({query:'024126018312',limit:10,category:'barcode',review_capability:'label_confirmation_v1'});
 assert.equal(volume.status,200);
 const unsafe=(await volume.json()).products[0];
 assert.equal(unsafe.requires_label_confirmation,true);
 assert.equal(unsafe.code,'024126018312');
 assert.equal(unsafe.nutrition_issue,'volume_basis_requires_confirmation');
 assert.deepEqual(unsafe.nutriments,{});
 assert.equal(unsafe.serving_size,undefined);
});

test('cache does not restore an old direct USDA response without an explicit gram basis',async()=>{
 const cache=load('utils/foodSearchCache.ts',{'@react-native-async-storage/async-storage':{
  getItem:async()=>JSON.stringify({products:[{_source:'usda',code:'123',nutriments:{'vitamin-c_100g':.01}}],timestamp:Date.now()}),
 }});
 assert.equal(await cache.getLocalCache('apple','generic'),null);
});

test('scoped package search sends the complete canonical label without changing the legacy response or nutrient basis',async()=>{
 const row={id:'0963bb3b-f75f-415e-ade5-49b7f5f16bdb',name:'Test keto bread',brand:'Test',barcode:'024126018312',
  serving_size:56,serving_unit:'g',serving_count:2,serving_description:'slices',
  macros_per:'serving',calories:100,protein:10,carbs:8,fat:4};
 const f=edgeFixture([row],{noHydration:true});
 const scoped=await f.run({query:row.barcode,category:'barcode',review_capability:'label_confirmation_v1'});
 assert.equal(scoped.status,200);
 const body=await scoped.json();
 assert.deepEqual(body.products[0]._declared_gram_serving_v1,{grams:56,label:'2 slices'});
 assert.equal(body.products[0].nutriments['energy-kcal_100g'],100*100/56);
 const legacy=await f.run({query:row.name});
 assert.equal((await legacy.json()).products[0]._declared_gram_serving_v1,undefined);
});
test('source label text cannot replace or supply a second mass/volume basis',()=>{
 const {declaredGramServing:d}=edgeFixture().api;
 assert.deepEqual(plain(d(28,'1 slice')),{grams:28,label:'1 slice'});
 assert.deepEqual(plain(d(28,'1 Slice (28g)')),{grams:28,label:'1 Slice'});
 assert.deepEqual(plain(d(28,'1/2 cup')),{grams:28,label:'1/2 cup'});
 for (const text of ['30 mL','1 cup (200 g)','<b>slice</b>']) assert.deepEqual(plain(d(28,text)),{grams:28,label:'28 g'});
 assert.equal(d(NaN,'1 slice'),undefined);
});

test('branded USDA GRM code is a known mass, not a request to confirm volume',async()=>{
 const row={fdcId:2793520,description:'Hawaiian Keto Bread',dataType:'Branded',brandName:'Lewis',gtinUpc:'00024126018312',servingSize:28,servingSizeUnit:'GRM',householdServingFullText:'1 Slice (28g)',foodNutrients:coreNutrients};
 const f=edgeFixture([],{fetch:async()=>Response.json({foods:[row]})});
 const response=await f.run({query:'Hawaiian Keto Bread',category:'barcode',review_capability:'label_confirmation_v1'});
 assert.equal(response.status,200);
 const [product]=(await response.json()).products;
 assert.deepEqual(product._declared_gram_serving_v1,{grams:28,label:'1 Slice'});
 assert.equal(product.requires_label_confirmation,undefined);
 assert.equal(product._usda_mass_basis_v1,'100g');
});

test('McDonald’s menu names classify as restaurant with or without a comma',()=>{
 for(const description of ["McDONALD'S Bacon Ranch Salad","McDONALD'S, Hamburger","Sandwich, McDonald’s crispy chicken"]){
  assert.equal(category.usdaCategory({dataType:'SR Legacy',fdcId:123,description}),'restaurant');
  assert.equal(category.catalogCategory({source:'usda',usda_fdc_id:123,name:description}),'restaurant');
 }
 assert.equal(category.usdaCategory({dataType:'SR Legacy',fdcId:123,description:'Hamburger, plain'}),'generic');
 assert.equal(category.catalogCategory({source:'usda',usda_fdc_id:123,name:"McDONALD'S sauce",barcode:'024126018312'}),'barcode');
});

test('restaurant search resolves apostrophe, typo and Spanish dish aliases at retrieval and matching',async()=>{
 const menu={...restaurantPancakes,name:"McDONALD'S, french fries",usda_fdc_id:'170721'};
 const generic={...plainPancakes,name:'French fries'};
 const branded={...packagedPancakes,name:"McDonald's French fries"};
 const cases=["McDonald’s french fries","McDonald's french fries",'mcdonalds french fries',
  'mcdonals french fries',"papas fritas de McDonald's",'mcdonalds papas fritas'];
 for(const query of cases){
  const f=edgeFixture([menu,generic,branded],{fetch:async()=>Response.json({foods:[]})});
  const res=await f.run({query,category:'restaurant'});
  const body=await res.json();
  const rpc=f.calls.find(c=>c.name==='search_food_catalog_v3');
  assert.ok(rpc.values.p_queries.some(q=>q==='mcdonald french fries'||q==='french fries mcdonald'));
  assert.equal(res.status,200);
  assert.deepEqual(plain(body.products.map(p=>[p._usda_fdc_id,p._search_category])),[['170721','restaurant']]);
 }
 const genericRes=await edgeFixture([menu,generic,branded]).run({query:'french fries',category:'generic'});
 assert.deepEqual(plain((await genericRes.json()).products.map(p=>p._db_id)),[generic.id]);
 const retailRes=await edgeFixture([menu,generic,branded]).run({query:'024126018312',category:'barcode'});
 assert.deepEqual(plain((await retailRes.json()).products.map(p=>p._db_id)),[branded.id]);
 assert.equal(core.normalizeQuery('papa cocida'),'potato cooked');
});
