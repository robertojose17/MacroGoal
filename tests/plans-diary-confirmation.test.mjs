import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { scheduledDiaryRows } from '../utils/scheduledNutrition.ts';
import { sumDailyNutrition } from '../utils/dailyNutrition.ts';
import { selectPlanRecipeLines } from '../utils/planRecipePreview.ts';

const days = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const utcFixture = new Date(2026,11,8,12).valueOf();
class FixtureDate extends Date {
  constructor(...args) { super(...(args.length ? args : [utcFixture])); }
}
const dinner = {
  id:'dinner-source',date:'2026-12-01',meal_type:'dinner',food_name:'Fixture dinner',brand:null,
  dish_description:'Recipe test',quantity:1.5,grams:150,serving_unit:'g',serving_description:'150 g',
  calories:195,protein:6,carbs:42,fats:1,fiber:3,food_id:null,food_item_id:null,
  nutrition_snapshot:{_source:'supabase',nutriments:{'sodium_100g':.2,'vitamin-c_100g':.02,'sugars_100g':0}},
};
const lunch = {...dinner,id:'lunch-source',meal_type:'lunch',dish_description:'Other dish',fiber:null};
for (const platform of ['ios','android']) {
  test(platform+' schedules chosen date and meal as pending, and Food confirmation preserves nutrients', async () => {
    const file = readFileSync(new URL('../app/(tabs)/(home)/index.'+platform+'.tsx',import.meta.url),'utf8');
    const start = file.indexOf('  const handleMarkEaten =');
    const end = file.indexOf('  // ── Planning derived values',start);
    assert.ok(start >= 0 && end > start);
    const code = stripTypeScriptTypes(file.slice(start,end));
    const alerts = [], destinations = [], added = [];
    let reads = 0;
    const supabase = {
      auth:{getUser:async()=>({data:{user:{id:'fixture-owner'}}})},
      from(table) {
        if (table === 'meal_plan_items') return {select:()=>({eq:async (key,value)=>{
          assert.deepEqual([key,value],['plan_id','assigned-menu']);return {data:[dinner,lunch]};
        }})};
        if (table === 'meals') return {upsert:row=>{
          const id = row.date+'-'+row.meal_type;
          destinations.push({...row,id});
          return {select:()=>({maybeSingle:async()=>({data:{id}})})};
        }};
        if (table === 'meal_items') return {
          select:()=>({eq:(key,mealId)=>({eq:async (status,value)=>{
            assert.deepEqual([key,status,value],['meal_id','is_scheduled',true]);
            return {data:added.filter(row=>row.meal_id===mealId && row.is_scheduled===true)};
          }})}),
          insert:async rows=>{added.push(...rows.map(row=>({...row,id:'inserted-'+added.length+'-'+row.food_name})));return {};},
          update:fields=>({eq:async (key,value)=>{
            assert.equal(key,'id'); assert.deepEqual(fields,{is_scheduled:false});
            Object.assign(added.find(row=>row.id===value),fields); return {};
          }}),
        };
        throw Error(table);
      },
    };
    const handlers = new Function('supabase','Date','DAYS','currentWeekPlan','weekOffset','scheduledDiaryRows',
      'setIsScheduling','loadData','t','Alert','console',code+';return {handleSchedulePlan,handleMarkEaten};')(
      supabase,FixtureDate,days,{Thu:'assigned-menu'},0,scheduledDiaryRows,()=>{},
      async()=>{reads++;},key=>key,{alert:(...args)=>alerts.push(args)},{log(){},warn(){},error(){}});
    await handlers.handleSchedulePlan();
    assert.equal(alerts.at(-1)[0],'home.scheduleDoneTitle');
    assert.deepEqual(destinations.map(d=>[d.user_id,d.date,d.meal_type]),
      [['fixture-owner','2026-12-10','dinner'],['fixture-owner','2026-12-10','lunch']]);
    const row = added.find(item=>item.meal_id==='2026-12-10-dinner');
    assert.equal(row.is_scheduled,true);
    assert.equal(row.quantity,1.5);
    assert.equal(row.fiber,3);
    assert.equal(added.find(item=>item.meal_id==='2026-12-10-lunch').fiber,null);
    assert.deepEqual(selectPlanRecipeLines([dinner,lunch],dinner.id),[dinner]);
    const readExtended = () => sumDailyNutrition([{meal_items:[{
      ...row,logged_source:row.off_data._source,logged_nutriments:row.off_data.nutriments,
    }]}]);
    assert.equal(readExtended().foods,0);
    await handlers.handleMarkEaten(row.id);
    assert.equal(row.is_scheduled,false);
    assert.deepEqual(readExtended().rows.map(n=>[n.key,n.amount]),[
      ['sugars',0],['sodium',300],['vitamin-c',30],
    ]);
    assert.equal(row.meal_id,'2026-12-10-dinner');
    assert.equal(reads,2);
  });
}
