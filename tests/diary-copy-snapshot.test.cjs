const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const name='Comida ficticia · QA',brand='QA-SNAPSHOT';
const row={id:'entry',meal_type:'breakfast',food_id:null,food_item_id:null,food_name:name,food_brand:brand,
 quantity:1,calories:1008,protein:60,carbs:124,fats:30,fiber:6,grams:210,serving_description:'1 porción'};
const source=fs.readFileSync('app/copy-from-previous.tsx','utf8');
const block=source.slice(source.indexOf('  const handleCopy ='),source.indexOf('  const getSelectedCount ='));
const compiled=ts.transpileModule(block+'\nresult.handleCopy=handleCopy;',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
function setup({rpc,platform='web',entries=[row]}={}){
 const writes=[],alerts=[],route=[],result={},block=[];
 vm.runInNewContext(compiled,{
  result,copyAttempt:{current:false},copyUncertain:false,setCopyUncertain:x=>block.push(x),setCopying:()=>{},selectedEntries:new Set(entries.map(e=>e.id)),
  hourGroups:[{entries}],supabase:{auth:{getUser:async()=>({data:{user:{id:'owner'}}})},rpc:async(n,p)=>{writes.push([n,p]);return rpc?rpc(n,p):{data:{meal_id:'m',meal_item_id:'i'},error:null};}},
  targetDate:'2026-11-29',Platform:{OS:platform},knownNonnegative:v=>Number.isFinite(v)&&v>=0,openDiary:()=>route.push('diary'),
  toLocalDateString:()=> '2026-11-29',Alert:{alert:(...args)=>alerts.push(args)},console:{log(){},error(){}},t:k=>k,
 });
 return {...result,writes,alerts,route,block};
}
test('copies a private nameless-ID snapshot once and navigates on verified web save',async()=>{
 const h=setup();await Promise.all([h.handleCopy(),h.handleCopy()]);await h.handleCopy();
 a.equal(h.writes.length,1);const [n,p]=h.writes[0];a.equal(n,'log_food');a.equal(p.p_food_name,name);a.equal(p.p_food_brand,brand);a.equal(p.p_calories,1008);a.equal(p.p_meal_type,'breakfast');a.equal(p.p_date,'2026-11-29');a.deepEqual(h.route,['diary']);
});
test('missing receipt cannot retry or claim success; directs the user to inspect the diary',async()=>{
 const h=setup({rpc:()=>({data:null,error:null})});await h.handleCopy();await h.handleCopy();
 a.equal(h.writes.length,1);a.deepEqual(h.block,[true]);a.deepEqual(h.route,[]);a.match(source,/Check your diary before copying again/);
});
test('native reports verified success, then dismisses to the diary',async()=>{
 const h=setup({platform:'ios'});await h.handleCopy();a.equal(h.writes.length,1);a.equal(h.alerts.length,1);
 a.deepEqual(h.route,[]);h.alerts[0][2][0].onPress();a.deepEqual(h.route,['diary']);
});
