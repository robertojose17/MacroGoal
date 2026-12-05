const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
function setup({sessionChanges=false}={}){
 const writes=[],queries=[],exports={},row={data:{id:'existing'},error:null};let polls=0;
 const supabase={auth:{getUser:async()=>({data:{user:{id:sessionChanges&&polls++===1?'other':'owner'}}})},from(name){
  return {select(){return {eq(k,v){queries.push([name,k,v]);return this;},maybeSingle:async()=>row};},
   insert(values){writes.push([name,values]);return {select:async()=>({data:values.map((_,i)=>({id:'new-'+i})),error:null})};}};
 }};
 const source=fs.readFileSync('utils/writeDiaryFoods.ts','utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
  exports,require(id){assert.equal(id,'@/lib/supabase/client');return {supabase};},
 });
 return {fn:exports.writeDiaryFoods,writes,queries};
}
const measured={food_name:'Fixture',quantity:.25,grams:null,serving_unit:'mL',calories:45,protein:1,carbs:2,fats:3,
 off_data:{_macrogoal_scan_volume_v1:{portion:{label:'240 mL',additionalNutrients:{sodium:{amount:180,unit:'mg'}}},consumedMl:60}}};
test('a reused measured snapshot is in the same insert as the consumed amount and core nutrition',async()=>{
 const {fn,writes,queries}=setup();const got=await fn('owner','2026-12-05','lunch',[measured,{...measured,food_name:'Other'}]);
 assert.deepEqual(queries,[['meals','user_id','owner'],['meals','date','2026-12-05'],['meals','meal_type','lunch']]);
 assert.equal(writes.length,1);assert.equal(writes[0][0],'meal_items');assert.equal(writes[0][1][0].grams,null);
 assert.deepEqual(writes[0][1][0].off_data,measured.off_data);assert.equal(got.meal_item_ids.length,2);
});
test('unknown required nutrition or a session change cannot partially write a saved meal',async()=>{
 for(const opts of [{sessionChanges:true},{}]){
  const {fn,writes}=setup(opts);
  await assert.rejects(fn('owner','2026-12-05','lunch',opts.sessionChanges?[measured]:[measured,{...measured,carbs:NaN}]));
  assert.equal(writes.length,0);
 }
});
