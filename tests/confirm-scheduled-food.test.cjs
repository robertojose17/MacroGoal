const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {stripTypeScriptTypes}=require('node:module');
const source=readFileSync('utils/confirmScheduledFood.ts','utf8');
const code=stripTypeScriptTypes(source.replace(/^import[^\n]+\n/,'')).replace(/export (async )?function/g,'$1function');
const display={id:'food',meal_id:'day-lunch',food_id:null,food_item_id:null,food_name:'Rice',food_brand:null,
 quantity:1,grams:100,serving_unit:'g',serving_description:'100 g',calories:130,protein:3,carbs:28,fats:.5,fiber:null,
 is_scheduled:true,planning_revision:'r1',reviewed_calendar_marker:null};
function harness(current,currentOwner='owner',invoke,afterOwner=currentOwner){
 const ops=[],writes=[];
 let authCalls=0;
 const q={
  eq(k,v){ops.push([k,'eq',String(v)]);return this;},
  filter(k,o,v){ops.push([k,o,v]);return this;},
  select(k){assert.equal(k,'id');return this;},
  async maybeSingle(){
    const matches=current&&ops.every(([key,op,value])=>{
      const live=key==='off_data->>_macrogoal_reviewed_calendar_v1' ? current.reviewed_calendar_marker
        : key==='off_data->_macrogoal_planning_v2->>revision' ? current.planning_revision : current[key];
      return op==='is' ? live===null&&value==='null' : String(live)===value;
    });
    if(!matches)return {data:null,error:null};
    writes.push(current.calories);current.is_scheduled=false;
    return {data:{id:current.id},error:null};
  },
 };
 const supabase={auth:{getUser:async()=>({data:{user:{id:authCalls++?afterOwner:currentOwner}}})},functions:{invoke},from:table=>{
   assert.equal(table,'meal_items');return {update:fields=>{assert.deepEqual(fields,{is_scheduled:false});return q;}};
 }};
 return {...new Function('supabase',code+';return {confirmScheduledFood,scheduledFoodConfirmation};')(supabase),ops,writes};
}
test('exact displayed 130 kcal confirms once, ambiguous or stale values do not write',async()=>{
 const h=harness({...display});
 const snapshot=h.scheduledFoodConfirmation(display,'owner');
 assert.ok(snapshot);assert.equal(snapshot.fiber,null);
 assert.equal(await h.confirmScheduledFood(snapshot),true);
 assert.equal(await h.confirmScheduledFood(snapshot),false);
 assert.deepEqual(h.writes,[130]);
 for(const current of [null,{...display,calories:260,grams:200,planning_revision:'r2'},
   {...display,calories:260},{...display,planning_revision:'nutrients-changed'},
   {...display,planning_revision:null},{...display,is_scheduled:false},{...display,reviewed_calendar_marker:'true'}]){
   const stale=harness(current);
   assert.equal(await stale.confirmScheduledFood(snapshot),false);
   assert.deepEqual(stale.writes,[]);
 }
 const legacy=harness({...display,planning_revision:null});
 assert.equal(await legacy.confirmScheduledFood(legacy.scheduledFoodConfirmation({...display,planning_revision:null},'owner')),true);
 const switched=harness({...display},'other');
 await assert.rejects(switched.confirmScheduledFood(snapshot),/diary_owner_changed/);
 assert.equal(switched.ops.length,0);
});
for(const platform of ['ios','android'])test(platform+' refreshes the stale checkmark and asks again',async()=>{
 const screen=readFileSync('app/(tabs)/(home)/index.'+platform+'.tsx','utf8');
 assert.match(screen,/pendingConfirmation: scheduledFoodConfirmation/);
 assert.match(screen,/handleMarkEaten\(item\)/);
 assert.match(screen,/planning_revision:off_data->_macrogoal_planning_v2->>revision/);
 const start=screen.indexOf('  const handleMarkEaten =');
 const end=screen.indexOf('\n  };',start);
 assert.ok(start>=0&&end>start);
 const code=stripTypeScriptTypes(screen.slice(start,end+5));
 const alerts=[];let reads=0;
 const act=new Function('foodConfirmationsInFlight','confirmScheduledFood','loadData','getAppLocale','Alert','t',
   code+';return handleMarkEaten;')({current:new Set()},async()=>false,async()=>{reads++;},()=> 'es', {alert:(...a)=>alerts.push(a)}, k=>k);
 await act({id:'food',pendingConfirmation:{id:'food'}});
 assert.equal(reads,1);assert.equal(alerts[0][0],'La comida cambió');
});

test('reviewed checkmark accepts only a matching protected receipt and never uses a legacy write',async()=>{
 const day='2026-12-20';
 const row={...display,reviewed_calendar_marker:'true'};
 const good={state:'confirmed',food_row_id:row.id,food_date:day,confirmed_at:'2026-12-20T15:26:18Z'};
 let routed=0;
 const h=harness(row,'owner',async (fn,{body})=>{
   assert.equal(fn,'generate-meal-plan');
   assert.deepEqual(body,{entrypoint:'reviewed_food_confirm',food_row_id:row.id,food_date:day});
   routed++;return {data:good};
 });
 assert.equal(h.scheduledFoodConfirmation(row,'owner'),null);
 const snapshot=h.scheduledFoodConfirmation(row,'owner',day);
 assert.equal(await h.confirmScheduledFood(snapshot),true);
 assert.equal(routed,1);
 assert.deepEqual(h.ops,[]);
 for(const data of [{...good,food_date:'2026-12-21'},{...good,food_row_id:'other'},
   {...good,confirmed_at:'unverified'},{...good,state:'pending'}]){
   const bad=harness(row,'owner',async()=>({data}));
   await assert.rejects(bad.confirmScheduledFood(snapshot),/food_confirmation_unverified/);
   assert.deepEqual(bad.ops,[]);
 }
 const switched=harness(row,'owner',async()=>({data:good}),'other');
 await assert.rejects(switched.confirmScheduledFood(snapshot),/diary_owner_changed/);
});
