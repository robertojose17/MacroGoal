const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const {DAILY_NUTRIENTS,DAILY_NUTRITION_SELECT,sumDailyNutrition}=require('../utils/dailyNutrition.ts');
const amounts=r=>Object.fromEntries(r.rows.map(x=>[x.key,[x.amount,x.known,x.catalog]]));
const meal=(...meal_items)=>({meal_items});

test('daily grams sum across meals and skip planned and duplicate entries',()=>{
 const fruit={id:'a',grams:150,logged_source:'usda',logged_usda_basis:'100g',logged_nutriments:{'vitamin-c_100g':0.01,'sugars_100g':10,'sodium_100g':0,'salt_100g':0.002}};
 const yogurt={id:'b',grams:60,food_items:{macros_per:'serving',serving_size:120,serving_unit:'g',vitamin_c_mg:6,sodium_mg:36,sugar_g:6}};
 const planned={id:'c',is_scheduled:true,grams:300,food_items:{macros_per:'100g',vitamin_c_mg:1000}};
 const r=sumDailyNutrition([meal(fruit),meal(yogurt,planned,fruit)]);
 assert.equal(r.foods,2);
 assert.deepEqual(amounts(r),{sugars:[18,2,1],salt:[0.003,1,0],sodium:[18,2,1],'vitamin-c':[18,2,1]});
});
test('missing or invalid data is not counted as zero; an explicit zero is valid',()=>{
 const r=sumDailyNutrition([meal({id:'a', grams:100, logged_source:'usda',logged_usda_basis:'100g',logged_nutriments:{'sodium_100g':0,'potassium_100g':null,'calcium_100g':-1}},
  {id:'b',grams:100,measured:{},food_items:{macros_per:'100g',sodium_mg:25}},
  {id:'c',grams:100,food_items:{macros_per:'serving',serving_size:50,serving_unit:'ml',sodium_mg:15}},
  {id:'d',grams:100,food_items:{macros_per:'100g',sodium_mg:'',calcium_mg:null}})]);
 assert.equal(r.foods,4);assert.deepEqual(amounts(r),{sodium:[0,1,0]});
});
test('logged snapshot wins and a nutrient is not added twice through an alias',()=>{
 const r=sumDailyNutrition([meal({id:'a',grams:100,logged_source:'supabase',
   logged_nutriments:{'sugars_100g':9,'sugar_100g':10,'potassium_100g':0.2,'vitamin-b9_100g':0.00005},
   food_items:{macros_per:'100g',sugar_g:14,potassium_mg:800,iron_mg:2,serving_unit:'g',nutriments:{'potassium_100g':0.6}}})]);
 assert.deepEqual(amounts(r),{sugars:[9,1,0],folate:[50,1,0],potassium:[200,1,0],iron:[2,1,1]});
});
test('empty date stays empty and planned-only entries never appear consumed',()=>{
 assert.deepEqual(sumDailyNutrition([meal({id:'planned',grams:23,is_scheduled:true})]),{foods:0,rows:[]});
 assert.deepEqual(sumDailyNutrition([]),{foods:0,rows:[]});
});
test('standalone raw external / ambiguous serving data does not become known nutrition',()=>{
 const r=sumDailyNutrition([meal({id:'x',grams:40,logged_source:'openfoodfacts',logged_nutriments:{'salt_100g':1}},
 {id:'y',grams:null,food_items:{macros_per:'100g',sodium_mg:99}},
 {id:'z',grams:40,food_items:{macros_per:'unknown',sodium_mg:99}})]);
 assert.deepEqual(r,{foods:3,rows:[]});
});
test('food screens embed the same disclosure in the calories card with selected date and log refresh',()=>{
 for(const suffix of ['','.ios','.android','.web']){
  const s=fs.readFileSync('app/(tabs)/(home)/index'+suffix+'.tsx','utf8');
  const sections=[...s.matchAll(/<DailyNutritionDisclosure date=\{(\w+)\(selectedDate\)\} refreshKey=\{meals\} dark=\{isDark\} style=\{\[styles\.caloriesCard,/g)];
  assert.equal(sections.length,1);assert.ok(s.indexOf('styles.caloriesContent',sections[0].index) < s.indexOf('</DailyNutritionDisclosure>',sections[0].index));
 }
 const details=fs.readFileSync('components/FoodDetailsLayout.tsx','utf8');
 assert.match(details,/<NutritionDisclosure open=\{showMicroDetails\}/);
 const panel=fs.readFileSync('components/DailyNutritionDisclosure.tsx','utf8');
 assert.match(panel,/if\(!open\)return/);
 assert.match(panel,/alignSelf:'flex-end'/);
 assert.match(panel,/accessibilityState=\{\{expanded:open\}\}/);
 assert.doesNotMatch(panel,/home\.dailyNutrition\.catalog|hideDetailedNutrition|showMoreNutrition/);
 assert.match(panel,/\.eq\('user_id',owner\)\.eq\('date',date\)/);
 assert.match(panel,/after\.data\.session\?\.user\.id!==owner/);
 for(const lang of ['en','es']){
  const strings=JSON.parse(fs.readFileSync('locales/'+lang+'.json','utf8'));
  assert.ok(strings.home.dailyNutrition.coverage);
 }
 assert.equal(new Set(DAILY_NUTRIENTS.map(r=>r.key)).size,DAILY_NUTRIENTS.length);
 assert.match(DAILY_NUTRITION_SELECT,/is_scheduled,logged_nutriments:off_data->nutriments/);
});
