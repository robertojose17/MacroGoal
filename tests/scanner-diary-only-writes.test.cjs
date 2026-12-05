const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const {DAILY_NUTRIENTS,sumDailyNutrition}=require('../utils/dailyNutrition.ts');
const {optionalFiber,scaleOptionalFiber}=require('../utils/optionalFiber.ts');

function fixture({tamper=false,changedOwner=false,missingMeal=false,withGramLabel=false}={}){
 const writes=[],queries=[],alerts=[],source='barcode',offData='{"product_name":"Label food"}';
 const compile=(file)=>ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const helper={exports:{}};
 vm.runInNewContext(compile('utils/scanDiaryOnlyPreview.ts'),{module:helper,exports:helper.exports,require:x=>x==='expo-crypto'?{randomUUID:require('node:crypto').randomUUID}:x==='@/utils/dailyNutrition'?{DAILY_NUTRIENTS}:{}});
 const mark=helper.exports.makeScanDiaryOnlyPreview('owner',tamper?'modified':offData);
 const plain={product_name:'Label food',brands:'Fixture',nutriments:{'energy-kcal_100g':200,proteins_100g:5,carbohydrates_100g:15,fat_100g:7.5}};
 const candidate={name:'Label food',brand:'Fixture',serving:'20 g',serving_g:20,nutrition:{calories:40,protein:1,carbs:3,fat:1.5},can_confirm:false,
   provenance:{kind:'physical_label'},additional_nutriments_100g:{sodium_100g:.5,'vitamin-c_100g':.02,sugars_100g:0,proteins_100g:300}};
 const product=withGramLabel?helper.exports.attachVerifiedGramLabel(plain,candidate):{product_name:'Label food',brands:'Fixture'};

 const selections=table=>({eq(){return this;},async maybeSingle(){return {data:missingMeal?null:{id:'existing-meal'}};}});
 const supabase={auth:{getUser:async()=>({data:{user:{id:changedOwner?'other':'owner'}}})},from(table){
  queries.push(table);assert.ok(['meals','meal_items'].includes(table),'unexpected table '+table);
  return {select(){return selections(table);},insert(rows){writes.push([table,...rows]);return table==='meals'?{select:()=>({single:async()=>({data:{id:'new-meal'}})})}:Promise.resolve({error:null});}};
 }};
 let catalogAttempts=0;
 const context=vm.createContext({...helper.exports,optionalFiber,scaleOptionalFiber,hasScanDiaryKey:true,scanDiaryKey:mark,scanDiarySaveLock:{current:false},
  source,offData,routeContext:{mode:'view',scanDiaryKey:mark},context:'',mode:'view',itemId:undefined,measured:null,onMealPlanSave:null,
  product,supabase,t:x=>x,date:'2026-11-24',mealType:'lunch',
  sourceRouteReadonly:()=>false,sourceReadonly:()=>false,selectedServingOptionKey:'g',numberOfServings:'40',
  getTotalGrams:()=>40,calculateMacros:()=>({calories:80,protein:2,carbs:6,fats:3,fiber:1}),extractNutrition:()=>({}),
  extractServingSize:()=>({description:'20 g'}),readProductPracticalPortions:()=>[],foodJsonSnapshot:x=>x,
  formatServing:(n,u)=>n+' '+u,safeNum:n=>Number(n),catalogPackageBarcode:()=>undefined,
  upsertFoodItem:async()=>{catalogAttempts++;throw Error('Catalog unavailable');},logFoodUsage:()=>{throw Error('Unexpected catalog log');},
  Alert:{alert:(...a)=>alerts.push(a)},setBannerQueue(){},setTimeout(){},console:{log(){},error(){}},
 });
 const file=ts.createSourceFile('screen.tsx',readFileSync('components/FoodDetailsLayout.tsx','utf8'),ts.ScriptTarget.ES2022,true,ts.ScriptKind.TSX);
 const names=new Map();
 const visit=n=>{if(ts.isVariableDeclaration(n))names.set(n.name.getText(file),n.initializer);ts.forEachChild(n,visit);};visit(file);
 for(const name of ['assertScanDiaryOwner','handleSave']){
  const expression=names.get(name).getText(file);
  vm.runInContext(ts.transpileModule('globalThis.'+name+'='+expression,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
 }
 return {writes,queries,alerts,context,plain,candidate,attach:helper.exports.attachVerifiedGramLabel,catalogAttempts:()=>catalogAttempts};
}
test('real Food Details Add to Meal writes just the diary even if catalog publishing is down',async()=>{
 const f=fixture();await Promise.all([f.context.handleSave(),f.context.handleSave()]);await f.context.handleSave();
 assert.deepEqual(f.queries,['meals','meal_items']);assert.equal(f.writes.length,1);
 const [table,entry]=f.writes[0];assert.equal(table,'meal_items');assert.equal(entry.meal_id,'existing-meal');
 assert.equal(entry.food_name,'Label food');assert.equal(entry.grams,40);assert.equal(entry.calories,80);
 assert.equal('food_id' in entry,false);assert.equal('food_item_id' in entry,false);
 assert.equal(f.catalogAttempts(),0);assert.equal(f.alerts.length,0);
});
test('first scan diary entry creates its meal and writes no food or catalog row',async()=>{
 const f=fixture({missingMeal:true});await f.context.handleSave();
 assert.deepEqual(f.writes.map(x=>x[0]),['meals','meal_items']);assert.equal(f.writes[1][1].meal_id,'new-meal');assert.equal(f.catalogAttempts(),0);
});
test('wrong owner or tampered preview fails closed before any diary or catalog write',async()=>{
 for(const opts of [{tamper:true},{changedOwner:true}]){
  const f=fixture(opts);await f.context.handleSave();
  assert.deepEqual(f.queries,[]);assert.equal(f.catalogAttempts(),0);assert.equal(f.alerts.length,1);
 }
});

test('verified gram label extras survive the actual diary save and nutrient total without overriding core label facts',async()=>{
 const f=fixture({withGramLabel:true});await f.context.handleSave();
 const entry=f.writes[0][1];
 assert.equal(entry.off_data._source,'supabase');
 assert.equal(entry.off_data.nutriments.proteins_100g,5);
 const totals=sumDailyNutrition([{meal_items:[{id:'a',grams:40,logged_source:entry.off_data._source,logged_nutriments:entry.off_data.nutriments}]}]);
 for(const [id,amount] of [['sodium',200],['vitamin-c',8],['sugars',0]])assert.equal(totals.rows.find(x=>x.key===id).amount,amount);
 assert.equal(f.attach(f.plain,{...f.candidate,brand:'different'}),f.plain);
 assert.equal(f.attach(f.plain,{...f.candidate,nutrition:{...f.candidate.nutrition,calories:35}}),f.plain);
 assert.equal(f.attach(f.plain,{...f.candidate,provenance:{kind:'source_record'}}),f.plain);
});
