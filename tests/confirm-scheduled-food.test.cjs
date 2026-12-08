const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {stripTypeScriptTypes}=require('node:module');
const source=readFileSync('utils/confirmScheduledFood.ts','utf8');
const code=stripTypeScriptTypes(source.replace(/^import[^\n]+\n/,'')).replace(/export (async )?function/g,'$1function');
const display={id:'food',meal_id:'day-lunch',food_id:null,food_item_id:null,food_name:'Rice',food_brand:null,
 quantity:1,grams:100,serving_unit:'g',serving_description:'100 g',calories:130,protein:3,carbs:28,fats:.5,fiber:null,
 is_scheduled:true,planning_revision:'r1'};
function harness(current,currentOwner='owner'){
 const ops=[],writes=[];
 const q={
  eq(k,v){ops.push([k,'eq',String(v)]);return this;},
  filter(k,o,v){ops.push([k,o,v]);return this;},
  select(k){assert.equal(k,'id');return this;},
  async maybeSingle(){
    const matches=current&&ops.every(([key,op,value])=>{
      const live=key.startsWith('off_data')?current.planning_revision:current[key];
      return op==='is' ? live===null&&value==='null' : String(live)===value;
    });
    if(!matches)return {data:null,error:null};
    writes.push(current.calories);current.is_scheduled=false;
    return {data:{id:current.id},error:null};
  },
 };
 const supabase={auth:{getUser:async()=>({data:{user:{id:currentOwner}}})},from:table=>{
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
   {...display,planning_revision:null},{...display,is_scheduled:false}]){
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
 const code=stripTypeScriptTypes(screen.slice(screen.indexOf('  const handleMarkEaten ='),screen.indexOf('  // The already-confirmed dates')));
 const alerts=[];let reads=0;
 const act=new Function('foodConfirmationsInFlight','confirmScheduledFood','loadData','getAppLocale','Alert','t',
   code+';return handleMarkEaten;')({current:new Set()},async()=>false,async()=>{reads++;},()=> 'es', {alert:(...a)=>alerts.push(a)}, k=>k);
 await act({id:'food',pendingConfirmation:{id:'food'}});
 assert.equal(reads,1);assert.equal(alerts[0][0],'La comida cambió');
});
