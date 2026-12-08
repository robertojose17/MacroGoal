import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { TEMPLATE_PLAN_CATALOG_SELECT, templatePlanNutrition } from '../utils/templatePlanNutrition.ts';
import { resizedPlanFood, scheduledDiaryRows } from '../utils/scheduledNutrition.ts';
import { sumDailyNutrition } from '../utils/dailyNutrition.ts';

const input = { grams: 100, food_item_id: 'rice' };
const rice = { id: 'rice', macros_per: 'serving', serving_unit: 'g', serving_size: 25,
  fiber: 0.5, sodium_mg: 25, sugar_g: 0, vitamin_c_mg: null };
test('template preserves null, printed zero and a verified linked mass basis', () => {
  assert.deepEqual(templatePlanNutrition(input), {fiber:null,nutrition_snapshot:null});
  assert.equal(templatePlanNutrition({...input, fiber_g: 0}, rice).fiber, 0);
  assert.equal(templatePlanNutrition(input, {...rice, id:'other'}).fiber, null);
  assert.equal(templatePlanNutrition(input, {...rice, serving_unit:'mL'}).fiber, null);
  assert.equal(templatePlanNutrition(input, {...rice, macros_per:null}).fiber, null);
});

test('plan portion doubles template fiber and sodium, preserves zero and unknown, only logs on confirmation', () => {
  const nutrition = templatePlanNutrition(input, rice);
  assert.equal(nutrition.fiber, 2);
  const item = {id:'one',food_name:'Rice',brand:null,quantity:1,grams:100,serving_unit:'g',
    serving_description:'100 g',calories:130,protein:3,carbs:28,fats:.5,food_id:null,food_item_id:'rice',...nutrition};
  const updated = resizedPlanFood(item, 2);
  assert.deepEqual(
    [updated.grams,updated.calories,updated.protein,updated.carbs,updated.fats,updated.fiber],
    [200,260,6,56,1,4]);
  const [diary] = scheduledDiaryRows([{...item,...updated}], []);
  assert.equal(diary.is_scheduled, true);
  assert.equal(diary.fiber, 4);
  const base = {id:'diary',grams:diary.grams,logged_source:diary.off_data._source,logged_nutriments:diary.off_data.nutriments};
  assert.equal(sumDailyNutrition([{meal_items:[{...base,is_scheduled:true}]}]).foods, 0);
  const rows = sumDailyNutrition([{meal_items:[{...base,is_scheduled:false}]}]).rows;
  assert.equal(rows.find(row => row.key === 'sodium').amount, 200);
  assert.equal(rows.find(row => row.key === 'sugars').amount, 0);
  assert.ok(!rows.some(row => row.key === 'vitamin-c'));
});


test('actual template preparation accepts deployed shape with no fiber before one atomic write', async () => {
  const source = readFileSync(new URL('../app/template-plan-detail.tsx',import.meta.url),'utf8');
  const handler = stripTypeScriptTypes(source.slice(
    source.indexOf('async function prepareMealPlanFromTemplate('),
    source.indexOf('export default function TemplatePlanDetailScreen(')));
  const row = {food_name:'Rice', grams:100, calories:130, protein_g:3, carbs_g:28, fats_g:.5, food_item_id:'rice'};
  const plan = {name:'Test template',day:{meals:{lunch:[row]}}};
  for (const catalogOk of [true,false]) {
    let reads=0;
    const supabase = {
      from(table) {
        if(table==='food_items') return {select:() => ({in:async (key, ids) => {
          reads++;
          assert.equal(key,'id'); assert.deepEqual(ids,['rice']);
          return catalogOk ? {data:[rice],error:null} : {data:null,error:{message:'offline'}};
        }})};
        throw new Error('unexpected write or read on '+table);
      },
    };
    const prepare = new Function('supabase','toLocalDateString','MEAL_DEFS','knownNonnegative','TEMPLATE_PLAN_CATALOG_SELECT','templatePlanNutrition',
      handler+';return prepareMealPlanFromTemplate;')(
      supabase, date => date.toISOString().slice(0,10), ['breakfast','lunch','dinner','snack'].map(key=>({key})),
      value=>typeof value==='number'&&Number.isFinite(value)&&value>=0,
      TEMPLATE_PLAN_CATALOG_SELECT,templatePlanNutrition);
    const payload=await prepare(plan);
    assert.equal(payload.items.length,1);
    assert.equal(payload.items[0].fiber,catalogOk ? 2 : null);
    assert.equal(payload.items[0].fats,.5);
    assert.equal(payload.items[0].meal_type,'lunch');
    assert.equal(payload.items[0].date,payload.startDate);
    assert.equal(reads,1);
    await assert.rejects(prepare({...plan,day:{meals:{lunch:[{...row,calories:null}]}}}),/incomplete/);
  }
});

test('AI-plan response with absent fiber stays unknown, and Save as Plan preserves decimals', async () => {
  const { scaleOptionalFiber } = await import('../utils/optionalFiber.ts');
  const source = readFileSync(new URL('../app/ai-meal-planner.tsx',import.meta.url),'utf8');
  const start = source.indexOf('function coerceBackendPlan(');
  const end = source.indexOf('\n}',start)+2;
  const coerce = new Function('scaleOptionalFiber',stripTypeScriptTypes(source.slice(start,end))+';return coerceBackendPlan;')(scaleOptionalFiber);
  const normalized = coerce({lunch:{items:[{name:'Missing'}, {name:'Known',fiber_g:0},{name:'Portion',fiber:0.625}]}});
  assert.deepEqual(normalized.lunch.items.map(x=>x.fiber),[null,0,0.625]);
  const save = source.slice(source.indexOf('  const handleSavePlan ='),source.indexOf('  // ── Derived values',source.indexOf('  const handleSavePlan =')));
  assert.match(save,/fiber:food.fiber/);
  assert.match(save,/fats:food.fats/);
});
