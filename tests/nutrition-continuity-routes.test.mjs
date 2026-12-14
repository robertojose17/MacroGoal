import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {nutritionForReuse} from '../utils/nutritionContinuity.ts';
import {savedMealDiaryRows} from '../utils/savedMealNutrition.ts';
import {resizedPlanFood,scheduledDiaryRows} from '../utils/scheduledNutrition.ts';
import {catalogPer100Nutrition,sumDailyNutrition} from '../utils/dailyNutrition.ts';
import {scaleOptionalFiber} from '../utils/optionalFiber.ts';

const usda={_source:'usda',_usda_mass_basis_v1:'100g',nutriments:{
 'energy-kcal_100g':100,'vitamin-c_100g':.02,'sugars_100g':0,'bad_100g':1,
},_macrogoal_selected_portion_v1:{version:1,description:'slice',quantity:2,grams:101.5},coach_private_details:'do not copy'};
const saved={food_id:null,food_item_id:null,food_name:'Fixture',food_brand:'fixture',servings_count:2,serving_amount:50.75,
 serving_unit:'slice',nutrition_snapshot:usda,calories:101.5,protein:2,carbs:5,fat:7,fiber:0,
 food_items:{name:'Other',brand:null,serving_size:100,macros_per:'100g',calories:500,protein:100,carbs:50,fat:10,fiber:0}};
const plan={id:'plan-item-1',food_name:'Fixture',brand:'fixture',grams:null,quantity:.25,serving_unit:'mL',serving_description:'60 mL',
 calories:25,protein:1.25,carbs:2.25,fats:1.75,fiber:null,food_id:null,food_item_id:null,
 nutrition_snapshot:{_macrogoal_scan_volume_v1:{
   portion:{name:'Fixture',label:'240 mL',brand:'fixture',ml:240,calories:100,protein:5,carbs:9,fat:7,fiber:null,
     additionalNutrients:{sodium:{amount:180,unit:'mg'},sugars:{amount:0,unit:'g'},bad:{amount:123,unit:'g'}}},
   consumedMl:60,
 }},};
test('saved-meal reuse preserves grams, multipliers, known zeros and original nutrition, not current catalog data',()=>{
 const [row]=savedMealDiaryRows([saved],1.5);
 assert.equal(row.quantity,3);assert.equal(row.grams,152.25);assert.equal(row.calories,152.25);
 assert.deepEqual(row.off_data._macrogoal_selected_portion_v1,{version:1,description:'slice',quantity:3,grams:152.25});
 assert.equal(row.off_data.nutriments['sugars_100g'],0);
 assert.equal(row.off_data.nutriments.bad_100g,undefined);
 assert.equal(row.off_data.coach_private_details,undefined);
 const totals=sumDailyNutrition([{meal_items:[{id:'1',grams:row.grams,logged_source:row.off_data._source,
  logged_usda_basis:row.off_data._usda_mass_basis_v1,logged_nutriments:row.off_data.nutriments}]}]);
 assert.ok(Math.abs(totals.rows.find(n=>n.key==='vitamin-c').amount-30.45)<1e-10);
});
test('planner resize preserves exact mL, unknown fiber and label facts, then scheduled diary counts only when logged',()=>{
 const updated=resizedPlanFood(plan,3);
 assert.equal(updated.quantity,.75);assert.equal(updated.grams,null);assert.equal(updated.serving_description,'180 mL');
 assert.equal(updated.fiber,null);
 const [row]=scheduledDiaryRows([{...plan,...updated}],[]);
 assert.equal(row.grams,null);assert.equal(row.off_data._macrogoal_scan_volume_v1.portion.fiber,null);
 const entry={id:'diary',grams:null,measured:row.off_data._macrogoal_scan_volume_v1,is_scheduled:true};
 assert.equal(sumDailyNutrition([{meal_items:[entry]}]).foods,0);
 entry.is_scheduled=false;
 const totals=sumDailyNutrition([{meal_items:[entry]}]);
 assert.equal(totals.rows.find(n=>n.key==='sodium').amount,135);
 assert.equal(totals.rows.find(n=>n.key==='sugars').amount,0);
 assert.ok(!('bad'in entry.measured.portion.additionalNutrients));
});
test('two foods with the same name schedule individually and the same source item does not re-add',()=>{
 const p2={...plan,id:'plan-item-2'};
 const rows=scheduledDiaryRows([plan,p2],[]);
 assert.equal(rows.length,2);
 assert.equal(scheduledDiaryRows([plan,p2],rows).length,0);
 assert.equal(scheduledDiaryRows([plan,p2],[{...rows[0],off_data:null}]).length,1);
});
test('catalog gram decisions preserve raw JSON when a typed column is missing and never turn mL into g',()=>{
 assert.deepEqual(catalogPer100Nutrition({macros_per:'serving',serving_size:25,serving_unit:'g',sodium_mg:30,vitamin_c_mg:null,
   nutriments:{'vitamin-c_100g':.02,'sodium_100g':.3,'salt_100g':0}}),
  {salt_100g:0,sodium_100g:.12,'vitamin-c_100g':.02});
 assert.deepEqual(catalogPer100Nutrition({macros_per:'serving',serving_size:25,serving_unit:'mL',sodium_mg:30}),{});
 assert.equal(nutritionForReuse({_source:'usda',nutriments:{'vitamin-c_100g':.02}}),null);
});
test('recents no longer remove diary entries, and all reuse surfaces carry only the supported nutrition shape',()=>{
 const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
 const add=read('app/add-food.tsx');
 const recent=add.slice(add.indexOf('  const handleQuickAddRecentFood'),add.indexOf('  const handleQuickAddSavedMeal'));
 assert.match(recent,/off_data:nutritionForReuse\(item.off_data/);assert.doesNotMatch(recent,/\.delete\(/);
 for(const platform of ['ios','android'])assert.match(read('app/(tabs)/(home)/index.'+platform+'.tsx'),/useNativePlanningWeek/);
 assert.match(read('hooks/useNativePlanningWeek.ts'),/assignAndSchedulePlanningDay\(owner,date,newPlan,priorPlan,rpc\)/);
 const calendar=read('supabase/migrations/20261208183100_planning_date_reconciliation.sql');
 assert.match(calendar,/planning_copy_snapshot_v1\(r.nutrition_snapshot,r.quantity,r.grams\)/);
 assert.match(calendar,/r.fiber,true,snap/);
 assert.match(read('app/my-meals.tsx'),/writeDiaryFoods\(user.id,date,mealType,savedMealDiaryRows\(mealItems\)\)/);
 for(const route of ['recipe-create','recipe-edit'])assert.match(read('app/'+route+'.tsx'),/nutrition_snapshot:nutritionForReuse/);
});

test('half of a My Meals item preserves null fiber, printed zero and a reported amount separately',()=>{
 const input=[{...saved,fiber:null},{...saved,fiber:0},{...saved,fiber:2.5},
   {...saved,calories:null,fiber:null,food_items:{...saved.food_items,fiber:null}}];
 assert.deepEqual(savedMealDiaryRows(input,.5).map(r=>r.fiber),[null,0,1.25,null]);
 assert.equal(scaleOptionalFiber(null,.5),null);
 assert.equal(scaleOptionalFiber(0,.5),0);
 assert.equal(scaleOptionalFiber(2.5,.5),1.25);
 const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
 for(const path of ['app/add-food.tsx','app/my-meals.tsx','app/my-meals-details.tsx'])assert.match(read(path),/savedMealDiaryRows\(/);
 assert.match(read('app/add-food.tsx'),/scaleOptionalFiber\(favorite.per100_fiber,multiplier\)/);
 assert.match(read('components/FoodDetailsLayout.tsx'),/mealItem.fiber===null/);
});
