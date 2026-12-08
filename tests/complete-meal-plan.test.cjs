const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {stripTypeScriptTypes}=require('node:module');
const {createHash}=require('node:crypto');
const {validateAiPlanFood,validateAiReplacement,validateAiPlanPayload}=require('../utils/planAiValidation.ts');
const food={name:'Rice',serving_size:100,serving_unit:'g',calories:130,protein:3,carbs:28,fats:.25,fiber:null};
const {content: source}={content:readFileSync('app/ai-meal-planner.tsx','utf8')};
const fixture=(planData)=>{
 const start=source.indexOf('  const handleReplace =');
 const end=source.indexOf('  // ── Save plan',start);
 const alerts=[],toasts=[];
 const initial={lunch:{items:[food]},dinner:{items:[{...food,name:'Old'}]}};
 let result=initial;
 const call=new Function('useCallback','replaceTarget','replaceText','userGoals','userPreferences','goalContext','generationBusy',
   'generationEpoch','isMounted','setReplacing','invokeAcceptedGoalGeneration','i18n','validateAiReplacement','validateAiPlanFood',
   'coerceBackendPlan','normalizePlan','getMealItems','setGeneratedPlan','setReplaceSheetVisible','showToast','setUserGoals',
   'setUserPreferences','setStep','Alert','t','console',
   stripTypeScriptTypes(source.slice(start,end))+';return handleReplace;')(
   f=>f,{mealType:'dinner'},'something else',{}, {},{current:{owner:'owner',snapshot:{}}},
   {current:false},{current:0},{current:true},()=>{},async()=>({readyToSave:true,planData}),{language:'en'},
   validateAiReplacement,validateAiPlanFood,d=>d,d=>d,d=>d?.items??[],f=>{result=f(result)},()=>{},s=>toasts.push(s),
   ()=>{},()=>{},()=>{},{alert:(...args)=>alerts.push(args)},s=>s,{log(){},error(){}});
 return {call,alerts,toasts,initial,get result(){return result}};
};

test('AI replacement rejects a missing, empty or false-zero meal before changing anything',async()=>{
 for (const fake of [{lunch:{items:[food]}},{dinner:{items:[]}},{dinner:{items:[{...food,calories:null}]}},
   {meals:[{meal_type:'dinner',items:[food]},{meal_type:'dinner',items:[food]}]}]) {
   const f=fixture(fake);await f.call();
   assert.equal(f.result,f.initial);assert.equal(f.toasts.length,0);assert.equal(f.alerts.length,1);
 }
 assert.equal(validateAiPlanPayload({breakfast:{items:[food]},snack:{items:[]}}),true);
 assert.equal(validateAiPlanPayload({breakfast:{items:[{...food,protein:null}]}}),false);
});

test('AI replacement commits only the selected meal, no matter what happened to lunch in the response',async()=>{
 const selected={items:[{...food,name:'New',fiber:0}]};
 const f=fixture({dinner:selected,lunch:{items:[{...food,name:'Wrong lunch'}]}});
 await f.call();
 assert.equal(f.result.lunch,f.initial.lunch);assert.equal(f.result.dinner,selected);
 assert.deepEqual(f.toasts,['aiMealPlanner.mealReplaced']);
});

test('atomic save client retries the identical pending UUID, gates owner changes, and acknowledges only confirmed writes',async()=>{
 const source=readFileSync('utils/saveCompleteMealPlan.ts','utf8').replace(/^import .*;\n/gm,'')
   .replace(/export (type|async function)/g,'$1');
 const receipts=[],stored=new Map(),ids=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'];
 let newIds=0,actor='owner',lose=true,swap=false;
 const auth={getUser:async()=>({data:{user:{id:actor}}})};
 const rpc=async(name,body)=>{
   assert.equal(name,'save_complete_meal_plan_v1');
   receipts.push(body);
   if(swap)actor='other';
   return {data:lose?null:body.p_request_id,error:null};
 };
 const storage={
   getItem:async key=>stored.get(key)??null,setItem:async(key,v)=>{stored.set(key,v);},removeItem:async key=>{stored.delete(key);},
 };
 const crypto={CryptoDigestAlgorithm:{SHA256:'sha256'},digestStringAsync:async(alg,value)=>createHash(alg).update(value).digest('hex'),
   randomUUID:()=>ids[newIds++]};
 const save=new Function('AsyncStorage','Crypto','supabase',stripTypeScriptTypes(source)+';return saveCompleteMealPlan;')(storage,crypto,{rpc,auth});
 const body={name:'Example',description:null,startDate:'2026-12-08',endDate:'2026-12-08',
   items:[{date:'2026-12-08',meal_type:'dinner',food_name:'Rice',quantity:1,calories:130,protein:3,carbs:28,fats:.25,fiber:null}]};
 await assert.rejects(save('owner',body),/plan_receipt_missing/);
 assert.equal(stored.size,1);
 assert.equal(newIds,1);
 await assert.rejects(save('other',{...body}),/account_changed/);
 assert.equal(receipts.length,1);
 lose=false;swap=true;
 await assert.rejects(save('owner',body),/account_changed/);
 assert.equal(stored.size,1);assert.equal(receipts[1].p_request_id,receipts[0].p_request_id);
 actor='owner';swap=false;
 const receipt=await save('owner',body);
 assert.equal(receipt.id,ids[0]);assert.deepEqual(receipts[2],receipts[0]);
 await receipt.acknowledge();
 assert.equal(stored.size,0);
 assert.equal((await save('owner',body)).id,ids[1]);
});
