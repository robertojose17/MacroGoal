import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {test} from 'node:test';
import {describePlanningFailure,planningDateDisplay,planningWeekDates,schedulePlanningDates,selectPlanningDayItems,selectedPlanningDates} from '../utils/planningCalendar.ts';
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
  test(platform+' executes confirmed dates, retries failed dates only, and checks off without changing nutrients',async()=>{
    const file=readFileSync(new URL('../app/(tabs)/(home)/index.'+platform+'.tsx',import.meta.url),'utf8');
    const first=file.indexOf('  const handleMarkEaten =');
    const end=file.indexOf('  // ── Derived values',first);
    assert.ok(first>=0&&end>first);
    const code=stripTypeScriptTypes(file.slice(first,end));
    const alerts=[],calls=[],added=[];
    let reads=0,failedOnce=false;
    let finishedRetry;
    const retry=new Promise(resolve=>{finishedRetry=resolve;});
    const rpc=async(name,args)=>{
      assert.equal(name,'planning_apply_day_v1');
      assert.equal(args.p_owner,OWNER);
      assert.equal(args.p_action,'schedule');
      assert.equal(args.p_expected_plan_id,args.p_plan_id);
      calls.push(args);
      if(args.p_date===TUE&&!failedOnce){failedOnce=true;return {data:null,error:{message:'fixture read failed'}};}
      const items=scheduledDiaryRows([dinner,lunch],[]);
      added.push(...items.map((row,i)=>({...row,id:args.p_date+'-'+i,meal_id:args.p_date+'-'+[dinner,lunch][i].meal_type})));
      return {data:{status:'scheduled',inserted:2,updated:0,removed:0},error:null};
    };
    const planning={schedule:(owner,days)=>schedulePlanningDates(owner,days,rpc)};
    const supabase={from(table){
      assert.equal(table,'meal_items');
      return {update:fields=>({eq:async(key,id)=>{
        assert.equal(key,'id'); assert.deepEqual(fields,{is_scheduled:false});
        Object.assign(added.find(row=>row.id===id),fields);return {};
      }})};
    }};
    const handlers=new Function('supabase','planning','refreshPlanningWeek','loadData','t','Alert','console',
      'planningDateDisplay','getAppLocale','describePlanningFailure','planningEs',code+';return {handleSchedulePlan,handleMarkEaten};')(
      supabase,planning,()=>{},async()=>{++reads;},key=>key,{alert:(...args)=>{
        alerts.push(args); if(alerts.length===2)finishedRetry();
      }},{log(){},warn(){},error(){}},planningDateDisplay,()=> 'en-US',describePlanningFailure,false);
    const shown=planningWeekDates(1,new Date(2026,11,13,23,59,59));
    const frozen=selectedPlanningDates(shown,{[MON]:'menu',[TUE]:'menu'});
    await handlers.handleSchedulePlan(OWNER,frozen);
    assert.equal(alerts[0][0],'Partially scheduled');
    assert.deepEqual(calls.map(v=>v.p_date),[MON,TUE]);
    assert.equal(added.length,2);
    alerts[0][2][1].onPress();
    await retry;
    assert.deepEqual(calls.map(v=>v.p_date),[MON,TUE,TUE]);
    assert.equal(alerts[1][0],'home.scheduleDoneTitle');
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
    await handlers.handleMarkEaten(row.id);
    assert.deepEqual(readExtended().rows.map(n=>[n.key,n.amount]),[
      ['sugars',0],['sodium',300],['vitamin-c',30],
    ]);
    assert.equal(row.meal_id,MON+'-dinner');
    assert.equal(reads,3);
  });
}
