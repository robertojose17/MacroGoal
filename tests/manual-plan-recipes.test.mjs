import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {makeManualPlanRecipe, manualPlanRecipeSnapshot, manualRecipeTarget, savedManualRecipePreview} from '../utils/manualPlanRecipe.ts';
import {buildReferenceGroceryList, buildSelectedGroceryList, formatGroceryAmount} from '../utils/planningGroceries.ts';
import {scheduledDiaryRows} from '../utils/scheduledNutrition.ts';
const planId = '0b86b1d2-5927-4e91-ad44-ee278274b04a';
const date = '2026-12-10';
const target = manualRecipeTarget(planId,date,'lunch');
const ingredient = (name,amount) => ({name,amount,calories:0,protein:0,carbs:0,fat:0});
const recipe = {id:'r1',name:'Toast',servings:2,description:'',image_url:null,source_name:'Test',
  source_url:'https://example.test/recipe',prep_time_minutes:5,
  calories_per_serving:200,protein_per_serving:10,carbs_per_serving:26,fat_per_serving:6,fiber_per_serving:null,
  ingredients:[ingredient('Milk','240 mL'), ingredient('Bread','2 slices'), ingredient('Salt','to taste')],
  instructions:['Toast and serve.'],reviews:[],tags:[]};
const dish = (id,value,servings) => ({ ...makeManualPlanRecipe(value,servings,servings+' servings'),
  id,plan_id:planId,date,meal_type:'lunch' });

test('Plans meal + offers Foods and Recipes with the exact source day and slot', () => {
  const src = readFileSync('app/meal-plan-detail.tsx','utf8');
  const section = src.slice(src.indexOf('  const handleAddFood'),src.indexOf('  const handleOpenRecipe'));
  const actions = [];
  const run = new Function('router','plan','planId','addTarget','setAddTarget',stripTypeScriptTypes(section)+';return chooseAddType;')(
    {push: action=>actions.push(action)}, {}, planId, {meal:'lunch',date}, ()=>{});
  run(true); run(false);
  assert.deepEqual(actions,[
    {pathname:'/plan-recipe-picker',params:{planId,date,meal:'lunch'}},
    {pathname:'/add-food',params:{planId,date,meal:'lunch',mode:'meal-plan'}},
  ]);
  assert.equal(manualRecipeTarget(planId,'2026-02-31','lunch'),null);
  assert.equal(manualRecipeTarget(planId,date,'unknown'),null);
});

test('stored recipe is a single dish; amounts scale by recipe yield and missing fiber stays unknown', () => {
  const row = dish('dish-1',recipe,1.5);
  assert.deepEqual([row.quantity,row.grams,row.calories,row.protein,row.carbs,row.fats,row.fiber],[1.5,null,300,15,39,9,null]);
  assert.equal(Object.hasOwn(row,'is_scheduled'),false);
  const saved = manualPlanRecipeSnapshot(JSON.parse(JSON.stringify(row.nutrition_snapshot)));
  assert.equal(saved.source_url,recipe.source_url);
  assert.deepEqual(savedManualRecipePreview(saved,1.5,'en').ingredients.map(ing=>ing.amount),['180 mL','1 1/2 slices','to taste']);
  assert.throws(()=>makeManualPlanRecipe({...recipe,diary_nutrition_complete:false},1,'1 serving'),/incomplete_recipe_nutrition/);
  assert.throws(()=>makeManualPlanRecipe({...recipe,ingredients:[]},1,'1 serving'),/invalid_plan_recipe/);
});

test('mixed and repeated recipes retain distinct instances and groceries use the exact assigned days', () => {
  const plain = {id:'apple',plan_id:planId,date,food_name:'Apple',quantity:120,grams:120,serving_unit:'g'};
  const other = {...recipe,id:'r2',ingredients:[ingredient('Rice','200 g')]};
  const rows = [plain,dish('r1-first',recipe,1.5),dish('r2',other,1),dish('r1-second',recipe,.5)];
  assert.deepEqual(rows.slice(1).map(row=>[row.id, manualPlanRecipeSnapshot(row.nutrition_snapshot).id]),
    [['r1-first','r1'],['r2','r2'],['r1-second','r1']]);
  const result = buildSelectedGroceryList('Plan',rows,[{date,planId},{date:'2026-12-11',planId}]);
  const actual = Object.fromEntries(result.categories.flatMap(category=>category.items.map(item=>[item.name,formatGroceryAmount(item,'en','No amount')])));
  assert.deepEqual(actual,{Apple:'240 g',Milk:'480 mL',Bread:'4 slices',Salt:'No amount · to taste',Rice:'200 g'});
});

test('only explicit scheduling produces a pending Food row, one per recipe, not one per ingredient', () => {
  const rows = [dish('one',recipe,1),dish('two',recipe,2)];
  const pending = scheduledDiaryRows(rows,[]);
  assert.equal(pending.length,2);
  assert.ok(pending.every(row=>row.is_scheduled));
  assert.deepEqual(pending.map(row=>[row.off_data._macrogoal_plan_item_v1,row.calories,row.fiber]),[['one',200,null],['two',400,null]]);
});

test('an interrupted save retries the exact instance without creating a second row and checks ownership', async () => {
  const source = readFileSync('utils/mealPlansApi.ts','utf8');
  const body = source.slice(source.indexOf('export async function addManualPlanRecipe'),source.indexOf('export async function addMealPlanItem')).replace('export async','async');
  let writes=0, tableReads=0, interrupted=true, owner='tester';
  const persisted = new Map();
  const supabase = {from: table => {
    const filters = {};
    return {
      select(){return this;},
      eq(key,value){filters[key]=value;return this;},
      async maybeSingle(){
        if(table==='meal_plans')return {data: filters.user_id===owner ? {id:planId,start_date:date,end_date:date} : null};
        tableReads++;
        if(interrupted)return {error:{message:'Network unavailable'}};
        const row=persisted.get(filters.id);
        return {data: row && row.plan_id===filters.plan_id && row.date===filters.date && row.meal_type===filters.meal_type ? {id:row.id}:null};
      },
      insert(candidate){
        writes++;
        return {select:()=>({single:async()=>{
          if(persisted.has(candidate.id))return {error:{code:'23505'}};
          persisted.set(candidate.id,candidate);
          if(interrupted)throw Error('Response lost after commit');
          return {data:{id:candidate.id}};
        }})};
      },
    };
  }};
  const assertMealPlanWriter = async guard => {if(guard.expectedUserId!==owner || !guard.isCurrent())throw Error('account_changed');};
  const add = new Function('supabase','assertMealPlanWriter','manualRecipeTarget','makeManualPlanRecipe',stripTypeScriptTypes(body)+';return addManualPlanRecipe;')(
    supabase,assertMealPlanWriter,manualRecipeTarget,makeManualPlanRecipe);
  const guard={expectedUserId:owner,isCurrent:()=>true};
  await assert.rejects(add(target,'same-id',recipe,1,'1 serving',guard),/plan_recipe_save_unconfirmed/);
  interrupted=false;
  await add(target,'same-id',recipe,1,'1 serving',guard);
  assert.deepEqual([persisted.size,tableReads,writes],[1,2,2]);
  await add(target,'distinct-id',recipe,2,'2 servings',guard);
  assert.equal(persisted.size,2);
  owner='other';
  await assert.rejects(add(target,'wrong-account',recipe,1,'1 serving',guard),/account_changed/);
  assert.equal(persisted.size,2);
});

test('the Add to Plan button submits the displayed servings once and returns to the same plan', async () => {
  const src = readFileSync('app/recipe-finder-detail.tsx','utf8');
  assert.match(src,/onPress=\{planAdd \? saveToPlan : handleOpenLogSheet\}/);
  assert.match(src,/!planAdd && !isPlanPreview && <Modal/);
  const handler=src.slice(src.indexOf('  const saveToPlan ='),src.indexOf('  if (!recipe || (isCoachReview'));
  const calls=[], pages=[], messages=[];
  const claim={current:false}, attempt={current:null}, live={current:true};
  let fail=true;
  const add=async (...args)=>{calls.push(args);if(fail)throw Error('Network');};
  const run=new Function('planLive','planAdd','recipe','addClaim','planRecipeReady','planAttempt','randomUUID','servings','setLogging','setPlanMessage','t','getAppLocale','addManualPlanRecipe','router','es',handler+';return saveToPlan;')(
    live,{target,ownerId:'owner'},recipe,claim,true,attempt,()=> 'one-id',1.5,()=>{},msg=>messages.push(msg),
    (_key,p)=>p.count+' servings',()=> 'en',add,{dismissTo:route=>pages.push(route)},false);
  await Promise.all([run(),run()]);
  assert.equal(calls.length,1);
  assert.match(messages.at(-1),/Retry/);
  fail=false;
  await run();
  assert.deepEqual(calls.map(args=>args.slice(0,5)), Array.from({length:2},()=>[target,'one-id',recipe,1.5,'1.5 servings']));
  assert.deepEqual(pages,[{pathname:'/meal-plan-detail',params:{planId}}]);
});

test('grocery views scale cans and cloves in both languages without inventing a package weight', () => {
  const english = {...recipe, servings:1, ingredients:[
    ingredient('Milk','120 mL'), ingredient('Beans','1 can'), ingredient('Garlic','2 cloves'),
    ingredient('Tomatoes','1 can (15 oz)'), ingredient('Salt','to taste'),
  ]};
  const spanish = {...english, ingredients:[
    ingredient('Milk','120 mL'), ingredient('Beans','1 lata'), ingredient('Garlic','2 dientes'),
    ingredient('Tomatoes','1 lata (15 oz)'), ingredient('Salt','al gusto'),
  ]};
  const dates = [{date,planId},{date:'2026-12-11',planId}];
  const views = [
    (rows) => buildSelectedGroceryList('Plan', rows, dates),
    (rows) => buildReferenceGroceryList('Plan', rows),
  ];
  const expected = [
    ['en', english, ['480 mL','4 cans','8 cloves','Unknown · 1 can (15 oz)','Unknown · to taste']],
    ['es', spanish, ['480 mL','4 latas','8 dientes','Unknown · 1 lata (15 oz)','Unknown · al gusto']],
  ];
  for (const [locale, value, amounts] of expected) {
    const row = dish('recipe-unit',value,2);
    const nextRow = {...row,date:'2026-12-11'};
    const byName = (list) => Object.fromEntries(list.categories.flatMap(category=>category.items.map(item=>[item.name,formatGroceryAmount(item,locale,'Unknown')])));
    const single = byName(buildSelectedGroceryList('Plan',[row],[dates[0]]));
    assert.equal(single.Milk,'240 mL');
    assert.equal(single.Beans,locale==='en'?'2 cans':'2 latas');
    assert.equal(single.Garlic,locale==='en'?'4 cloves':'4 dientes');
    const actual = [views[0]([row]), views[1]([row,nextRow])];
    for (const list of actual) {
      const names = byName(list);
      assert.deepEqual(['Milk','Beans','Garlic','Tomatoes','Salt'].map(name=>names[name]),amounts);
    }
    const pending = dates.map(() => scheduledDiaryRows([row],[]));
    assert.ok(pending.every(rows=>rows.length===1 && rows[0].is_scheduled && rows[0].calories===400));
  }
});
