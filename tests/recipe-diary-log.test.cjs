const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { recipeDiaryRow, recipeLogDestination } = require('../utils/recipeDiaryLog.ts');
const { scheduledDiaryRows } = require('../utils/scheduledNutrition.ts');
const { sumDailyNutrition } = require('../utils/dailyNutrition.ts');

const recipe = { name:'Rice and beans', calories_per_serving:300.25, protein_per_serving:11.5,
  carbs_per_serving:45.2, fat_per_serving:5.2, fiber_per_serving:null, diary_nutrition_complete:true };
const now = new Date(2026, 11, 8, 19);

test('Recipe Finder preserves explicit Food date/meal and uses the existing local supper default', () => {
  assert.deepEqual(recipeLogDestination(undefined, undefined, now), {date:'2026-12-08',meal:'dinner'});
  assert.deepEqual(recipeLogDestination('2026-12-07','lunch',now), {date:'2026-12-07',meal:'lunch'});
  assert.deepEqual(recipeLogDestination('2026-12-07','snacks',now), {date:'2026-12-07',meal:'snack'});
  assert.equal(recipeLogDestination('2026-12-09','lunch',now), null);
  for (const bad of ['2026-02-30','2026-13-01','1/2/2026','',null]) assert.equal(recipeLogDestination(bad, undefined, now), null);
});

test('Recipe Finder scales actual portions without fake cooked weight, rounding or invented fiber', () => {
  assert.deepEqual(recipeDiaryRow(recipe,1.5,'1.5 servings'), {
    food_name:'Rice and beans',quantity:1.5,grams:null,serving_unit:'serving',serving_description:'1.5 servings',
    calories:450.375,protein:17.25,carbs:45.2*1.5,fats:5.2*1.5,fiber:null,is_scheduled:false,
  });
  assert.equal(recipeDiaryRow({...recipe,fiber_per_serving:0},2,'2 servings').fiber,0);
  assert.equal(recipeDiaryRow({...recipe,fiber_per_serving:2.25},1.5,'1.5 servings').fiber,3.375);
  assert.throws(()=>recipeDiaryRow({...recipe,diary_nutrition_complete:false},1,'1 serving'),/incomplete_recipe_nutrition/);
  assert.throws(()=>recipeDiaryRow({...recipe,protein_per_serving:null},1,'1 serving'),/incomplete_recipe_nutrition/);
});

test('the actual Recipe Finder log handler writes the selected destination once and never writes from Plans', async () => {
  const source=readFileSync('app/recipe-finder-detail.tsx','utf8');
  const start=source.indexOf('  const handleLogToDiary =');
  const end=source.indexOf('  const handleOpenLogSheet =',start);
  const handler=source.slice(start,end).replace('(supabase as any)','supabase');
  for (const [isPlanPreview, planAdd] of [[false,undefined],[true,undefined],[false,{target:{}}]]) {
    const writes=[], addClaim={current:false}, noop=()=>{};
    const fitRequest={current:{owner: "owner"}},fitResultOwner={current:"owner"},fitNotes=[];
    const writeDiaryFoods=async (...args)=>{writes.push(args);};
    const run=new Function('useCallback','planAdd','isPlanPreview','recipe','addClaim','isCoachReview','coachReview','logServings',
      'logDestination','logOwner','setLogging','setLogSheetVisible','showToast','t','getAppLocale','writeDiaryFoods',
      'es','reviewValid','recipeDiaryRow','fitRequest','fitResultOwner','setFitLoading','setMacroFitNote',handler+';return handleLogToDiary;')(
      f=>f,planAdd,isPlanPreview,recipe,addClaim,false,null,1.5,{date:'2026-12-07',meal:'lunch'},'owner',
      noop,noop,noop,k=>k,()=> 'en',writeDiaryFoods,false,true,recipeDiaryRow,fitRequest,fitResultOwner,noop,note=>fitNotes.push(note));
    await Promise.all([run(),run()]);
    assert.equal(writes.length,isPlanPreview||planAdd?0:1);
    if(!isPlanPreview&&!planAdd){
      assert.deepEqual(writes[0].slice(0,3),['owner','2026-12-07','lunch']);
      assert.equal(writes[0][3][0].quantity,1.5);
      assert.equal(writes[0][3][0].fiber,null);
      assert.equal(writes[0][3][0].is_scheduled,false);
      assert.equal(fitRequest.current,null);
      assert.equal(fitResultOwner.current,null);
      assert.deepEqual(fitNotes,[null]);
    }
  }
  assert.match(source,/onPress=\{planAdd \? saveToPlan : handleOpenLogSheet\}/);
  assert.match(source,/onPress=\{handleLogToDiary\}/);
  assert.match(source,/RECIPE_LOG_MEALS\.map/);
  assert.doesNotMatch(handler,/p_meal_type:\s*'breakfast'|from\('foods'\)/);
});

test('scheduled dish preserves portion, canonical known nutrients, chosen date and slot, pending until Food checkmark', () => {
  const dish = {id:'plan-item',food_name:'Rice and beans',brand:null,quantity:1.5,grams:150,serving_unit:'serving',
    serving_description:'1.5 servings',calories:187.5,protein:10.2,carbs:20,fats:4,fiber:null,food_item_id:null,food_id:null,
    nutrition_snapshot:{_source:'supabase',nutriments:{sodium_100g:.2,'vitamin-c_100g':0,unknown_100g:null}}};
  for (const platform of ['ios','android']) {
    const src=readFileSync('app/(tabs)/(home)/index.'+platform+'.tsx','utf8');
    assert.match(src,/planning\.schedule\(owner,confirmed\)/);
    assert.match(src,/handleSchedulePlan\(owner,selected\)/);
    assert.match(src,/confirmScheduledFood\(item.pendingConfirmation\)/);
    assert.match(src,/date: toLocalDateString\(selectedDate\)/);
  }
  const [item]=scheduledDiaryRows([dish],[]);
  assert.equal(item.quantity,1.5);
  assert.equal(item.grams,150);
  assert.equal(item.is_scheduled,true);
  assert.equal(item.fiber,null);
  assert.equal(item.off_data._macrogoal_plan_item_v1,'plan-item');
  const nutritionItem={id:'diary-fixture',grams:item.grams,is_scheduled:item.is_scheduled,
    logged_nutriments:item.off_data.nutriments, logged_source:item.off_data._source};
  assert.equal(sumDailyNutrition([{meal_items:[nutritionItem]}]).foods,0);
  const confirmed=sumDailyNutrition([{meal_items:[{...nutritionItem,is_scheduled:false}]}]);
  assert.deepEqual(confirmed.rows.map(({key,amount})=>[key,amount]),[['sodium',300],['vitamin-c',0]]);
});

test('Food reopens a logged recipe and saves by servings without inventing grams', async () => {
  const { recipeDiaryEditPortion }=require('../utils/recipeDiaryLog.ts');
  const { scaleScannedPortion, scannedServingDiaryFields }=require('../utils/scannedMeasuredPortion.ts');
  const row=recipeDiaryRow(recipe,.5,'0.5 serving');
  const binding=recipeDiaryEditPortion({...row,id:'recipe-item'},'Serving');
  assert.equal(binding.quantity,.5);
  assert.equal(recipeDiaryEditPortion({...row,food_item_id:'existing-food'},'Serving'),null);
  assert.equal(recipeDiaryEditPortion({...row,grams:100},'Serving'),null);
  const preview=scaleScannedPortion(binding.portion,'1,5','serving');
  assert.equal(preview.grams,null);
  assert.equal(preview.quantity,1.5);
  assert.equal(preview.fiber,null);

  const contents=readFileSync('components/FoodDetailsLayout.tsx','utf8');
  assert.match(contents,/recipeDiaryEditPortion\(mealItem,/);
  const code=contents.slice(contents.indexOf('  const saveMeasuredToMeal=async()=>{'),contents.indexOf('  const handleSave = async () => {'));
  const calls=[], routes=[], noop=()=>{}, lock={current:false};
  const deps={
    measured:binding.portion,measuredValues:preview,measuredCanSave:true,measuredSaving:lock,
    scannedServingDiaryFields,numberOfServings:'1,5',measuredUnit:'serving',setIsMeasuredSaving:noop,
    supabase:{
      auth:{getUser:async()=>({data:{user:{id:'owner'}}})},
      from(table){assert.equal(table,'meal_items');return {update(fields){calls.push(fields);return {
        eq(key,value){calls.push([key,value]);return this;},
        is(key,value){calls.push([key,value]);return this;},
        select(){return this;}, single:async()=>({data:{id:'recipe-item'}}),
      };}};},
    },
    assertScanDiaryOwner:noop,measuredEdit:{owner:'owner',route:'route',recipeQuantity:.5},
    latestEditRoute:{current:'route'},itemId:'recipe-item',t:(_,o)=>o.quantity+' servings',getAppLocale:()=> 'en-US',
    onSaveComplete:noop,router:{back:()=>routes.push('back')},Alert:{alert:()=>routes.push('error')},
  };
  const run=new Function(...Object.keys(deps),code+';return saveMeasuredToMeal;')(...Object.values(deps));
  await run();
  assert.deepEqual(calls,[{
    grams:null,quantity:1.5,calories:recipe.calories_per_serving*1.5,protein:recipe.protein_per_serving*1.5,
    carbs:recipe.carbs_per_serving*1.5,fats:recipe.fat_per_serving*1.5,fiber:null,serving_unit:'serving',
    serving_description:'1.5 servings',
  },['id','recipe-item'],['quantity',.5],['grams',null]]);
  assert.deepEqual(routes,['back']);
});
