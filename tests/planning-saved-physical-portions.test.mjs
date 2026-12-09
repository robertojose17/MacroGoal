import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { manualPlanRecipeSnapshot, makeManualPlanRecipe } from '../utils/manualPlanRecipe.ts';
import { parsePlanPortion } from '../utils/recipeQuantity.ts';
import { resizedPlanFood, scheduledDiaryRows } from '../utils/scheduledNutrition.ts';
import { buildReferenceGroceryList, buildSelectedGroceryList, formatGroceryAmount } from '../utils/planningGroceries.ts';

const source=readFileSync('app/meal-plan-detail.tsx','utf8');
const states=source.slice(source.indexOf('function buildInitialStates('),source.indexOf('function computeLiveMacros('));
const save=source.slice(source.indexOf('  const handleSaveItem ='),source.indexOf('  const handleAddFood ='));
const makeHandlers=new Function('deps',stripTypeScriptTypes(`
  const {manualPlanRecipeSnapshot,makeManualPlanRecipe,getAppLocale,parsePlanPortion,resizedPlanFood,updateMealPlanItem,Alert,t,planId,setPlan,setItemEditStates,itemEditStates}=deps;
  ${states}
  ${save}

`)+";return {buildInitialStates,handleSaveItem};");
const fixture=(extra={})=>({
  id:'item-1',plan_id:'plan-a',date:'2026-12-07',food_name:'Milk',brand:null,quantity:1,grams:null,
  serving_unit:null,serving_description:'240 mL',calories:120,protein:4,carbs:12,fats:6,
  fiber:0,food_item_id:null,food_id:null,nutrition_snapshot:null,...extra,
});
const selections=['2026-12-08','2026-12-10'].map(date=>({date,planId:'plan-a'}));
const grocery=result=>formatGroceryAmount(result.categories[0].items[0],'en-US','missing');

async function saveAndReopen(row,value) {
  let saved; let displayed={items:[row]}; let refreshed={};
  const edit={};
  const {buildInitialStates,handleSaveItem}=makeHandlers({
    manualPlanRecipeSnapshot,makeManualPlanRecipe,getAppLocale:()=> 'en-US',parsePlanPortion,resizedPlanFood,itemEditStates:edit,planId:'plan-a',
    t:x=>x,Alert:{alert(...args){assert.fail(args.join(' '));}},
    updateMealPlanItem:async(plan,id,body)=>{
      assert.equal(plan,row.plan_id);assert.equal(id,row.id);
      saved=JSON.parse(JSON.stringify({...row,...body}));
    },
    setPlan:setter=>{displayed=setter(displayed);},
    setItemEditStates:setter=>{refreshed=setter(refreshed);},
  });
  Object.assign(edit,buildInitialStates([row]));
  edit[row.id].servings=value;
  await handleSaveItem(row);
  assert.equal(displayed.items[0].serving_description,saved.serving_description??undefined);
  assert.deepEqual(refreshed,buildInitialStates([saved]));
  return saved;
}

for (const [label,unit,second,twice,thrice,week] of [
  ['240 mL',null,'1.5','480 mL','720 mL','1,440 mL'],
  ['2 slices','slices','1.5','4 slices','6 slices','12 slices'],
  ['1 serving','serving','1.5','2 servings','3 servings','6 servings'],
  ['½ cup','cup','1.5','1 cup','1.5 cups','3 cups'],
]) {
  test('Plans resize, save and reopen '+label+' keeps physical amount in both grocery views',async()=>{
    const original=fixture({serving_description:label,serving_unit:unit});
    const doubled=await saveAndReopen(original,'2');
    assert.deepEqual([doubled.quantity,doubled.grams,doubled.calories,doubled.protein,doubled.fiber],[2,null,240,8,0]);
    assert.equal(grocery(buildReferenceGroceryList('Menu',[doubled])),twice);
    const repeated=await saveAndReopen(doubled,second);
    assert.deepEqual([repeated.quantity,repeated.grams,repeated.calories,repeated.protein,repeated.fiber],[3,null,360,12,0]);
    assert.equal(grocery(buildReferenceGroceryList('Menu',[repeated])),thrice);
    assert.equal(grocery(buildSelectedGroceryList('Week',[repeated],selections)),week);
    assert.equal(scheduledDiaryRows([repeated],[])[0].serving_description,repeated.serving_description);
  });
}

test('Verified mass and scanner measurement retain priority; ambiguous amounts are not invented',async()=>{
  const grams=await saveAndReopen(fixture({grams:100,serving_unit:'g',serving_description:'100 g'}),'200');
  assert.equal(grocery(buildReferenceGroceryList('Menu',[grams])),'200 g');
  assert.equal(grams.calories,240);
  const scan=fixture({serving_unit:'mL',nutrition_snapshot:{_macrogoal_scan_volume_v1:{
    portion:{name:'Milk',label:'1 cup (240 mL)',measure:{amount:240,unit:'mL'},
      calories:120,protein:4,carbs:12,fat:6,fiber:null},consumedAmount:240,consumedMl:240,
  }}});
  const measured=await saveAndReopen(scan,'2');
  assert.equal(grocery(buildReferenceGroceryList('Menu',[measured])),'480 mL');
  for(const ambiguous of ['to taste','2–3 slices','1 bag (240 mL)']){
    const row=await saveAndReopen(fixture({serving_description:ambiguous,fiber:null}),'2');
    assert.equal(row.fiber,null);
    assert.equal(row.grams,null);
    assert.equal(grocery(buildReferenceGroceryList('Menu',[row])),'missing');
  }
});
