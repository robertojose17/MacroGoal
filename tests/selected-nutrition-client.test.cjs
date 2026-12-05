const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),{pathToFileURL}=require('node:url');
const ts=require(process.env.BARCODE_RECOVERY_NODE_MODULES?process.env.BARCODE_RECOVERY_NODE_MODULES+'/typescript':'typescript');
const serving=require('../utils/searchServing.ts');
const artifacts=process.env.NUTRITION_CLIENT_ARTIFACTS==='1';
const sourcePaths={'selectedNutritionCapture.proposal.ts':'utils/selectedNutritionCapture.ts','preferredUsdaPortion.proposal.ts':'utils/preferredUsdaPortion.ts','FoodDetailsLayout.catalog-portions-proposal.tsx':'components/FoodDetailsLayout.tsx','food-search.capture-proposal.tsx':'app/food-search.tsx','add-food.capture-proposal.tsx':'app/add-food.tsx','foodSearchUtils.practical-proposal.ts':'utils/foodSearchUtils.ts'};
const file=n=>fs.readFileSync(artifacts?path.join(__dirname,n):path.resolve(__dirname,'..',sourcePaths[n]),'utf8');
function compile(s){return ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;}
function moduleFrom(s,require){const m={exports:{}};vm.runInNewContext(compile(s),{module:m,exports:m.exports,require,console});return m.exports;}
function callback(source,name){const f=ts.createSourceFile('file.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let result;function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(f)===name&&n.initializer&&ts.isCallExpression(n.initializer))result=n.initializer.arguments[0].getText(f);ts.forEachChild(n,visit);}visit(f);assert(result,name);return compile('const callback='+result+';').replace(/const callback = /,'globalThis.callback = ');}
function focusCallback(source){const f=ts.createSourceFile('file.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let found;function visit(n){if(ts.isCallExpression(n)&&n.expression.getText(f)==='useFocusEffect'&&ts.isCallExpression(n.arguments[0])){const fn=n.arguments[0].arguments[0];if(fn.getText(f).includes('usdaHydrationActive.current = true'))found=fn.getText(f);}ts.forEachChild(n,visit);}visit(f);assert(found);return compile('const focus='+found+';').replace(/const focus = /,'globalThis.focus = ');}
function client(){let owner={userId:'first',epoch:'a'},calls=[],answer=null;const mod=moduleFrom(file('selectedNutritionCapture.proposal.ts'),()=>({selectedNutritionScope:async()=>owner,invokeSelectedNutritionCapture:async(o,body)=>{calls.push(body);return answer?answer(o,body):{data:{...body,status:'captured',complete:true}};}}));return {...mod,calls,owner:v=>owner=v,answer:v=>answer=v};}
test('actual search selection callback captures once then preserves provisional confirmation guard',async()=>{
 const c=client(),routes=[];const ctx={captureSelectedNutrition:c.captureSelectedNutrition,searchSelectionNeedsConfirmation:p=>p.pending,searchConfirmationRoute:()=>({pathname:'/search-food-confirmation'}),router:{push:r=>routes.push(r)},logFoodUsage:()=>{},params:{},mealType:'lunch',date:'today',mode:'view',context:undefined,returnTo:undefined,targetMealId:undefined,planId:undefined,console:{log(){}}};vm.runInNewContext(callback(file('food-search.capture-proposal.tsx'),'handleSelectProduct'),ctx);
 const product={code:'012345678905',_source:'openfoodfacts',pending:true,product_name:'Pending'};ctx.callback({product,source:'off'});ctx.callback({product,source:'off'});for(let i=0;i<30;i++)await Promise.resolve();assert.equal(c.calls.length,1);assert.equal(c.calls[0].provider,'openfoodfacts');assert.equal(c.calls[0].source_id,product.code);assert(routes.every(r=>r.pathname==='/search-food-confirmation'));assert(!('nutriments'in c.calls[0]));
});
test('capture callback preserves zero display and ignores snapshot response nutrition',async()=>{const c=client(),p={_usda_fdc_id:'123',nutriments:{protein:0}};c.answer(async(o,b)=>({data:{...b,status:'captured',complete:true,nutriments:{protein:99}}}));assert.equal(await c.captureSelectedNutrition(p),'captured');assert.equal(p.nutriments.protein,0);});
test('owner flip pending result cannot be accepted or replayed into old account',async()=>{const c=client();let resolve;c.answer(()=>new Promise(r=>resolve=r));const pending=c.captureSelectedNutrition({_usda_fdc_id:'123'});while(!resolve)await Promise.resolve();c.owner({userId:'second',epoch:'b'});resolve({data:{...c.calls[0],status:'captured',complete:true}});assert.equal(await pending,'unavailable');assert.equal(c.calls.length,1);});
test('uncertain dispatch is not retried; recovery/manual no external capture',async()=>{const c=client();c.answer(async()=>{throw Error('lost');});assert.equal(await c.captureSelectedNutrition({_usda_fdc_id:'123'}),'unknown');await c.captureSelectedNutrition({_usda_fdc_id:'123'});assert.equal(c.calls.length,1);assert.equal(await c.captureSelectedNutrition({_usda_fdc_id:'123',_serving_authority:'confirmed_correction'}),'ineligible');assert.equal(await c.captureSelectedNutrition({_manual_food_id:'manual',code:'012345678905'}),'ineligible');});
test('more than128 acknowledged captures continue, recent success coalesces and old success may refresh',async()=>{const c=client();for(let i=1;i<=150;i++)assert.equal(await c.captureSelectedNutrition({_usda_fdc_id:String(i)}),'captured');assert.equal(c.calls.length,150);await c.captureSelectedNutrition({_usda_fdc_id:'150'});assert.equal(c.calls.length,150);await c.captureSelectedNutrition({_usda_fdc_id:'1'});assert.equal(c.calls.length,151);});
test('128 uncertain reservations never evict or retry; changed account epoch has separate capacity',async()=>{const c=client();c.answer(async()=>{throw Error('lost');});for(let i=1;i<=128;i++)assert.equal(await c.captureSelectedNutrition({_usda_fdc_id:String(i)}),'unknown');assert.equal(await c.captureSelectedNutrition({_usda_fdc_id:'129'}),'unavailable');assert.equal(await c.captureSelectedNutrition({_usda_fdc_id:'1'}),'unknown');assert.equal(c.calls.length,128);c.owner({userId:'second',epoch:'b'});c.answer(async(o,b)=>({data:{...b,status:'captured',complete:true}}));assert.equal(await c.captureSelectedNutrition({_usda_fdc_id:'129'}),'captured');assert.equal(c.calls.length,129);});
test('all actual AddFood selection callbacks retain provisional guard and deduplicate capture',async()=>{const c=client(),routes=[],ctx={captureSelectedNutrition:c.captureSelectedNutrition,searchSelectionNeedsConfirmation:()=>true,searchConfirmationRoute:()=>({pathname:'/search-food-confirmation'}),router:{push:r=>routes.push(r)},params:{},mealType:'lunch',date:'today',mode:'meal-plan',context:'my_meals_builder',returnTo:undefined,planId:'plan'};for(const name of ['handleOpenSearchResultDetails','handleQuickAddSearchResultToMealPlan','handleQuickAddSearchResult']){vm.runInNewContext(callback(file('add-food.capture-proposal.tsx'),name),ctx);await ctx.callback({product:{_source:'openfoodfacts',code:'012345678905'},source:'off'});}for(let i=0;i<30;i++)await Promise.resolve();assert.equal(routes.length,3);assert(routes.every(r=>r.pathname==='/search-food-confirmation'));assert.equal(c.calls.length,1);});
const p={code:'173944',_usda_fdc_id:'173944',product_name:'Bananas, raw',nutriments:{},_portion_evidence:{version:1,provider:'usda',fdcId:'173944',foodDescription:'Bananas, raw',retrievedAt:'2026-11-08T00:00:00Z',portions:[{description:'small',amount:1,grams:101},{description:'medium',amount:1,grams:118},{description:'large',amount:1,grams:136}]}};
async function detailHarness(product=p){const shared=await import(pathToFileURL(artifacts?path.join(__dirname,'foodPortions.github-ff43e511.mjs'):path.resolve(__dirname,'../supabase/functions/_shared/foodPortions.mjs')).href);const pref=moduleFrom(file('preferredUsdaPortion.proposal.ts'),()=>shared).preferredUsdaPortion;const state={},captures=[];let valid=true;
 const ctx={...serving,measured:null,sourceReadonly:()=>false,source:'search',mode:'view',itemId:undefined,food_item_id:undefined,offData:JSON.stringify(product),routeContext:{},viewRouteKey:'route',latestViewRoute:{current:'route'},viewGeneration:{current:{begin:()=>()=>valid,invalidate:()=>valid=false}},usdaHydrationActive:{current:true},viewLoadComplete:{current:false},viewSelectionRequest:{current:null},resolveCatalogUsdaPortions:async()=>null,captureSelectedNutrition:async(...args)=>captures.push(args),preferredUsdaPortion:pref,exactFdcId:v=>typeof v==='string'&&/^\d+$/.test(v)?v:null,readUsdaPortions:shared.readUsdaPortions,normalizeUsdaProduct:x=>shared.applyUsdaPortion(x,x._portion_evidence),persistUsdaSelection:async()=>({status:'not_applicable'}),usdaIdentityIsCurrent:()=>true,extractNutrition:()=>({calories:89,protein:1,carbs:23,fat:0,fiber:2}),safeNum:x=>x||0,extractServingSize:()=>({grams:100}),resolveProductGrams:x=>Number(x.serving_quantity)||100,extractUnitFromString:()=>({unitName:null,unitCount:1}),singularizeUnit:x=>x,checkFavoriteStatus:async()=>{},Alert:{alert:()=>{throw Error('load alert')}},t:x=>x,console:{log(){},error(){}}};
 for(const key of ['Product','Per100Macros','FoodItemRef','ServingUnit','ServingAmount','NumberOfServings','SelectedServingOptionKey','Loading'])ctx['set'+key]=value=>{state[key]=value;};
 vm.runInNewContext(callback(file('FoodDetailsLayout.catalog-portions-proposal.tsx'),'loadViewData'),ctx);ctx.loadViewData=ctx.callback;
 vm.runInNewContext(focusCallback(file('FoodDetailsLayout.catalog-portions-proposal.tsx')),ctx);
 return {ctx,state,captures,refocus:ctx.focus};
}
test('actual initial detail load selects measured medium; refocus preserves user edits',async()=>{const h=await detailHarness();await h.ctx.loadViewData();assert.equal(h.state.ServingAmount,118);assert.equal(h.state.SelectedServingOptionKey,'portion:1');assert.equal(h.state.NumberOfServings,'1');assert.equal(h.captures.length,1);h.state.ServingAmount=50;h.state.NumberOfServings='2';await h.refocus();assert.equal(h.state.ServingAmount,50);assert.equal(h.state.NumberOfServings,'2');assert.equal(h.captures.length,1);});
test('actual detail load keeps grams fallback without source weights and ignores late selection after cancellation',async()=>{const noEvidence={...p,_portion_evidence:null};const h=await detailHarness(noEvidence);await h.ctx.loadViewData();assert.equal(h.state.ServingAmount,100);assert.equal(h.state.SelectedServingOptionKey,'default');const late=await detailHarness(noEvidence);let resolve;late.ctx.persistUsdaSelection=()=>new Promise(r=>resolve=r);const pending=late.ctx.loadViewData();while(!resolve)await Promise.resolve();late.ctx.usdaHydrationActive.current=false;late.ctx.viewGeneration.current.invalidate();resolve({status:'not_applicable'});await pending;assert.equal(late.state.ServingAmount,undefined);});
test('actual search row adapter uses cached source medium and matching quick-add mass without I/O',async()=>{
 const shared=await import(pathToFileURL(artifacts?path.join(__dirname,'foodPortions.github-ff43e511.mjs'):path.resolve(__dirname,'../supabase/functions/_shared/foodPortions.mjs')).href);
 const preference=moduleFrom(file('preferredUsdaPortion.proposal.ts'),()=>shared);
 const build=moduleFrom(file('foodSearchUtils.practical-proposal.ts'),name=>{
  if(name.includes('portionLabel'))return require('../utils/portionLabel.mjs');
  if(name.includes('searchServing'))return serving;
  if(name.includes('preferredUsdaPortion'))return preference;
  if(name.includes('searchSelectionSafety'))return {searchSelectionNeedsConfirmation:p=>p.pending};
  if(name.includes('openFoodFacts'))return {normalizeUsdaProduct:p=>shared.applyUsdaPortion(p,p._portion_evidence),extractServingSize:p=>({grams:Number(p.serving_quantity),displayText:p.serving_size}),extractNutritionPerServing:(p,g)=>({calories:89*g/100,protein:g/100,carbs:23*g/100,fat:0,fiber:2*g/100})};
  if(name.includes('servingDisplay'))return {formatFoodRowServing:s=>s};
  if(name.includes('supabase'))return {supabase:new Proxy({},{get(){throw Error('no database I/O in row adapter')}})};
  return {};
 }).buildResultItem;
 const row=build(p,'supabase');assert.equal(row.product.serving_quantity,118);assert.equal(row.servingText,'1 medium (118g)');assert.equal(row.displayCalories,89*118/100);
 const absent=build({...p,_portion_evidence:null},'supabase');assert.equal(absent.product.serving_quantity,100);assert.match(absent.servingText,/100 g/);
 const restaurant={...p,product_name:"McDONALD'S, Hamburger",_search_category:'restaurant',_portion_evidence:null,serving_size:'100 g',serving_quantity:100};
 const restaurantRef=build(restaurant,'supabase');assert.equal(restaurantRef.requiresQuantity,true);assert.equal(restaurantRef.servingText,'100 g');
 const restaurantItem=build({...restaurant,_portion_evidence:{...p._portion_evidence,foodDescription:restaurant.product_name,portions:[{amount:1,grams:103,description:'item'}]}},'supabase');assert.equal(restaurantItem.servingText,'1 item (103g)');assert.notEqual(restaurantItem.requiresQuantity,true);
 const provisional=build({...p,pending:true},'off');assert.equal(provisional.requiresConfirmation,true);assert.equal(provisional.servingText,'');assert.equal(provisional.hasNutrition,false);
 const corrected=build({...p,_serving_authority:'confirmed_correction',serving_quantity:16,serving_size:'1 piece (16 g)'},'supabase');assert.equal(corrected.product.serving_quantity,16);
});

test('UUID-only actual first detail load obtains bound source medium and preserves canonical macros',async()=>{
 const h=await detailHarness({...p,_usda_fdc_id:undefined,_portion_evidence:null,_db_id:'0963bb3b-f75f-415e-ade5-49b7f5f16bdb'});let calls=0;
 h.ctx.resolveCatalogUsdaPortions=async id=>{calls++;assert.equal(id,'0963bb3b-f75f-415e-ade5-49b7f5f16bdb');return {foodItemId:id,fdcId:'173944',foodDescription:p.product_name,portionEvidence:p._portion_evidence};};
 await h.ctx.loadViewData();assert.equal(calls,1);assert.equal(h.state.ServingAmount,118);assert.equal(h.state.SelectedServingOptionKey,'portion:1');assert.equal(h.state.Per100Macros.calories,89);
 h.state.ServingAmount=72;await h.refocus();assert.equal(calls,1);assert.equal(h.state.ServingAmount,72);
});
test('UUID hydration rejects different description and late route result; edit/correction skip resolver',async()=>{
 const base={...p,_usda_fdc_id:undefined,_portion_evidence:null,_db_id:'0963bb3b-f75f-415e-ade5-49b7f5f16bdb'};
 const h=await detailHarness(base);h.ctx.resolveCatalogUsdaPortions=async()=>({fdcId:'173944',foodDescription:'Different food',portionEvidence:p._portion_evidence});await h.ctx.loadViewData();assert.equal(h.state.ServingAmount,100);assert.equal(h.state.Product._usda_fdc_id,undefined);
 for(const correction of [false,true]){const x=await detailHarness(correction?{...base,_serving_authority:'confirmed_correction'}:base);if(!correction)x.ctx.mode='edit';x.ctx.resolveCatalogUsdaPortions=async()=>{throw Error('should not resolve')};await x.ctx.loadViewData();assert.equal(x.state.Product._usda_fdc_id,undefined);}
 const late=await detailHarness(base);let resolve;late.ctx.resolveCatalogUsdaPortions=()=>new Promise(r=>resolve=r);const pending=late.ctx.loadViewData();while(!resolve)await Promise.resolve();late.ctx.usdaHydrationActive.current=false;resolve({fdcId:'173944',foodDescription:p.product_name,portionEvidence:p._portion_evidence});await pending;assert.equal(late.state.Product,undefined);
});
test('actual UUID skinless apple first opening chooses exact source161g, not old182g heuristic',async()=>{
 const envelope={version:1,provider:'usda',fdcId:'171689',foodDescription:'Apples, raw, without skin',retrievedAt:'2026-11-08T00:00:00Z',portions:[{key:'0',sourcePortionId:'89199',amount:1,grams:161,description:'medium (3" dia)'}]};
 const h=await detailHarness({_db_id:'0963bb3b-f75f-415e-ade5-49b7f5f16bdb',product_name:envelope.foodDescription,serving_size:'182 g',serving_quantity:100,nutriments:{}});
 h.ctx.resolveCatalogUsdaPortions=async id=>({foodItemId:id,fdcId:'171689',foodDescription:envelope.foodDescription,portionEvidence:envelope});await h.ctx.loadViewData();assert.equal(h.state.ServingAmount,161);assert.equal(h.state.SelectedServingOptionKey,'portion:0');assert.equal(h.state.Product._usda_fdc_id,'171689');
});

test('actual Search Details defaults to the full printed package serving',async()=>{
 const h=await detailHarness({...p,product_name:'Bread',_search_category:'barcode',_declared_gram_serving_v1:{grams:56,label:'2 slices'}});
 h.ctx.persistUsdaSelection=()=>{throw Error('no extra USDA portion lookup for a printed serving')};
 await h.ctx.loadViewData();
 assert.equal(h.state.ServingAmount,56);
 assert.equal(h.state.NumberOfServings,'1');
 assert.equal(h.state.SelectedServingOptionKey,'package_serving');
});
test('actual Search Details opens in grams without fabricating a portion for generic rows',async()=>{
 const h=await detailHarness({...p,_search_category:'generic',_portion_evidence:null});
 await h.ctx.loadViewData();
 assert.equal(h.state.ServingAmount,1);
 assert.equal(h.state.NumberOfServings,'');
 assert.equal(h.state.SelectedServingOptionKey,'g');
});
test('actual Search Details retains distinct exact raw versus cooked household equivalents',async()=>{
 for (const [form,grams] of [['cooked',158],['dry',185]]) {
  const desc='Rice, '+form;
  const h=await detailHarness({...p,_search_category:'generic',product_name:desc,_portion_evidence:{...p._portion_evidence,foodDescription:desc,portions:[{amount:1,grams,description:'cup'}]}});
  await h.ctx.loadViewData();
  assert.equal(h.state.ServingAmount,grams);
  assert.equal(h.state.SelectedServingOptionKey,'portion:0');
 }
});
test('printed-serving quantities scale every known nutrient without inventing missing values',()=>{
 const {sumDailyNutrition}=require('../utils/dailyNutrition.ts');
 for (const [count,grams] of [['0,5',14],['1',28],['2',56]]) {
  const pack=serving.searchPackageServing({_search_category:'barcode',_declared_gram_serving_v1:{grams:28,label:'1 slice'}});
  assert.equal(pack.label,'1 slice (28 g)');
  const actual=pack.grams*serving.positiveServingQuantity(count);
  assert.equal(actual,grams);
  const r=sumDailyNutrition([{meal_items:[{id:'a',grams:actual,logged_source:'supabase',logged_nutriments:{'sodium_100g':0.5,'sugars_100g':0,'calcium_100g':0.08}}]}]);
  const nutrients=Object.fromEntries(r.rows.map(x=>[x.key,x.amount]));
  assert.ok(Math.abs(nutrients.calcium-grams*.8)<1e-8);
  assert.equal(nutrients.sodium,grams*5);
  assert.equal(nutrients.sugars,0);
  assert.equal(nutrients['vitamin-d'],undefined);
 }
 for(const value of ['','0','-1','1 garbage','2,3.4','Infinity'])assert.equal(serving.positiveServingQuantity(value),null);
});

test('real Food Details saves precision while the display can round',()=>{
 const source=file('FoodDetailsLayout.catalog-portions-proposal.tsx');
 const ast=ts.createSourceFile('FoodDetailsLayout.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 let implementation;
 function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='calculateMacros')implementation=n.initializer.getText(ast);ts.forEachChild(n,visit);}
 visit(ast);
 const ctx={per100Macros:{calories:125,protein:5.5,carbs:4.5,fats:2.5,fiber:0},getTotalGrams:()=>14,calcMacros:require('../utils/macros.ts').calcMacros,macroDisplayGrams:Math.round};
 vm.runInNewContext(compile('globalThis.calculate='+implementation),ctx);
 assert.equal(ctx.calculate().calories,17.5);
 assert.ok(Math.abs(ctx.calculate().protein-0.77)<1e-12);
 assert.equal(ctx.calculate(true).calories,18);
});

test('the package picker shows only one editable count and names multipacks as servings',()=>{
 const packaging=(grams,label)=>serving.searchPackageServing({_search_category:'barcode',_declared_gram_serving_v1:{grams,label}});
 const slice=packaging(28,'1 slice');
 assert.equal(slice.label,'1 slice (28 g)'); // Search result still shows the complete serving.
 assert.equal(serving.packageServingPickerLabel(slice,'en'),'Slice (28 g)');
 assert.equal(slice.grams*serving.positiveServingQuantity('0.5'),14);
 const multi=packaging(56,'2 slices');
 assert.equal(serving.packageServingPickerLabel(multi,'en'),'Serving (2 slices, 56 g)');
 assert.equal(serving.packageServingPickerLabel(multi,'es'),'Porción (2 slices, 56 g)');
 assert.equal(multi.grams*serving.positiveServingQuantity('2'),112);
 assert.equal(serving.packageServingPickerLabel(packaging(120,'1/2 cup'),'en'),'Serving (1/2 cup, 120 g)');
 assert.equal(serving.packageServingPickerLabel(packaging(28,'28 g'),'en'),'Serving (28 g)');
 const source=file('FoodDetailsLayout.catalog-portions-proposal.tsx');
 assert.match(source,/key:'package_serving',label:packageServingPickerLabel\(declared,i18n.language\)/);
});
