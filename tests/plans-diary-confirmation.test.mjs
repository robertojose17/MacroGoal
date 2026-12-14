import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {test} from 'node:test';
import {assignAndSchedulePlanningDay,describePlanningFailure,planningWeekDates,selectPlanningDayItems,selectedPlanningDates} from '../utils/planningCalendar.ts';
import {scheduledDiaryRows} from '../utils/scheduledNutrition.ts';
import {sumDailyNutrition} from '../utils/dailyNutrition.ts';
import {selectPlanRecipeLines} from '../utils/planRecipePreview.ts';

const OWNER='fixture-owner';
const MON='2026-12-14',TUE='2026-12-15';
const dinner={
  id:'dinner-source',date:'2026-12-01',meal_type:'dinner',food_name:'Fixture dinner',brand:null,
  dish_description:'Recipe test',quantity:1.5,grams:150,serving_unit:'g',serving_description:'150 g',
  calories:195,protein:6,carbs:42,fats:1,fiber:3,food_id:null,food_item_id:null,
  nutrition_snapshot:{_source:'supabase',nutriments:{'sodium_100g':.2,'vitamin-c_100g':.02,'sugars_100g':0}},
};
const lunch={...dinner,id:'lunch-source',meal_type:'lunch',dish_description:'Other dish',fiber:null};

test('Monday–Sunday dates remain local; only one-source-day menus can repeat',()=>{
  const shown=planningWeekDates(1,new Date(2026,11,13,23,59,59));
  const after=planningWeekDates(1,new Date(2026,11,14,0,0,1));
  assert.equal(shown[0],MON);
  assert.equal(shown[6],'2026-12-20');
  assert.equal(after[0],'2026-12-21');
  assert.deepEqual(selectedPlanningDates(shown,{[MON]:'menu'}),[{date:MON,planId:'menu'}]);
  assert.deepEqual(selectPlanningDayItems([dinner,lunch],MON),[dinner,lunch]);
  const full=[{...dinner,date:MON},{...lunch,date:TUE}];
  assert.deepEqual(selectPlanningDayItems(full,TUE),[full[1]]);
  assert.deepEqual(selectPlanningDayItems(full,after[0]),[]);
});

for(const platform of ['ios','android']){
  test(platform+' schedules the selected date in one operation and checks off without changing nutrients',async()=>{
    const file=readFileSync(new URL('../app/(tabs)/(home)/index.'+platform+'.tsx',import.meta.url),'utf8');
    const first=file.indexOf('  const changePlanningDay =');
    const end=file.indexOf('  const ',first+22);
    const markStart=file.indexOf('  const handleMarkEaten =');
    const markEnd=file.indexOf('  // ── Derived values',markStart);
    assert.ok(first>=0&&end>first&&markStart>=0&&markEnd>markStart);
    const code=stripTypeScriptTypes(file.slice(first,end)+file.slice(markStart,markEnd));
    assert.doesNotMatch(file,/home\.scheduleThisPlan|handleSchedulePlan/);
    assert.ok(file.indexOf('home.groceryList')<file.indexOf('home.proPlans'));
    assert.ok(file.indexOf('home.proPlans')<file.indexOf('home.myPlans'));
    const alerts=[],calls=[],added=[];
    let reads=0;
    const rpc=async(name,args)=>{
      assert.equal(name,'planning_assign_and_schedule_v1');
      assert.equal(args.p_owner,OWNER);
      assert.equal(args.p_plan_id,'menu');
      assert.equal(args.p_expected_plan_id,null);
      calls.push(args);
      if(args.p_date===TUE)return {data:null,error:{message:'planning_empty_plan'}};
      const items=scheduledDiaryRows([dinner,lunch],[]);
      added.push(...items.map((row,i)=>({...row,id:args.p_date+'-'+i,meal_id:args.p_date+'-'+[dinner,lunch][i].meal_type})));
      return {data:{status:'scheduled',inserted:2,updated:0,removed:0},error:null};
    };
    const planning={choose:(owner,date,plan,expected,premium)=>{
      assert.equal(premium,false);
      return assignAndSchedulePlanningDay(owner,date,plan,expected,rpc);
    }};
    const confirmScheduledFood=async ({id})=>{
      Object.assign(added.find(row=>row.id===id),{is_scheduled:false}); return true;
    };
    const handlers=new Function('confirmScheduledFood','foodConfirmationsInFlight','planning','refreshPlanningWeek','loadData','t','Alert',
      'describePlanningFailure','planningEs','premiumAccess','planningAccessFor','isPlanningLimit','WEEKLY_DAY_LIMIT','isToday',
      code+';return {changePlanningDay,handleMarkEaten};')(
      confirmScheduledFood,{current:new Set()},planning,()=>{},async()=>{++reads;},key=>key,{alert:(...args)=>alerts.push(args)},
      describePlanningFailure,false,{},()=>false,()=>false,'limit',()=>false);
    await handlers.changePlanningDay(OWNER,MON,null,'menu');
    assert.deepEqual(calls.map(v=>v.p_date),[MON]);
    assert.equal(added.length,2);
    assert.equal(alerts.length,0);
    await handlers.changePlanningDay(OWNER,TUE,null,'menu');
    assert.equal(alerts[0][1],'The menu is empty.');
    assert.equal(added.length,2);
    const row=added.find(item=>item.meal_id===MON+'-dinner');
    assert.equal(row.is_scheduled,true);
    assert.equal(row.quantity,1.5);
    assert.equal(row.fiber,3);
    assert.equal(added.find(item=>item.meal_id===MON+'-lunch').fiber,null);
    assert.deepEqual(selectPlanRecipeLines([dinner,lunch],dinner.id),[dinner]);
    const readExtended=()=>sumDailyNutrition([{meal_items:[{
      ...row,logged_source:row.off_data._source,logged_nutriments:row.off_data.nutriments,
    }]}]);
    assert.equal(readExtended().foods,0);
    await handlers.handleMarkEaten({id:row.id,pendingConfirmation:{id:row.id}});
    assert.deepEqual(readExtended().rows.map(n=>[n.key,n.amount]),[
      ['sugars',0],['sodium',300],['vitamin-c',30],
    ]);
    assert.equal(row.meal_id,MON+'-dinner');
    assert.equal(reads,2);
  });
}
