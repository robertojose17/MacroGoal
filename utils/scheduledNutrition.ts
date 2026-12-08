import { readScannedServingDiary, scannedServingDiaryFields } from './scannedMeasuredPortion.ts';
import type { Json, Tables } from '../lib/supabase/types';
import { nutritionForReuse } from './nutritionContinuity.ts';
import { resizePrintedPlanningPortion } from './planningGroceries.ts';
type Plan=Pick<Tables<'meal_plan_items'>,'id'|'food_name'|'brand'|'quantity'|'grams'|'serving_unit'|'serving_description'|'calories'|'protein'|'carbs'|'fats'|'fiber'|'food_item_id'|'food_id'|'nutrition_snapshot'>;
type Existing=Pick<Tables<'meal_items'>,'off_data'|'food_name'|'quantity'|'grams'|'serving_description'|'calories'|'protein'|'carbs'|'fats'|'fiber'>;
const obj=(x:unknown):Record<string,Json|undefined>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,Json|undefined>:{};
const signature=(x:Pick<Plan,'food_name'|'quantity'|'grams'|'serving_description'|'calories'|'protein'|'carbs'|'fats'|'fiber'>|Existing)=>
 JSON.stringify([x.food_name?.trim().toLowerCase(),x.quantity,x.grams,x.serving_description,x.calories,x.protein,x.carbs,x.fats,x.fiber??null]);

export function scheduledDiaryRows(plan:readonly Plan[],existing:readonly Existing[]){
 const ids=new Set(existing.map(row=>obj(row.off_data)._macrogoal_plan_item_v1).filter(id=>typeof id==='string'));
 const legacy=new Map<string,number>();
 for(const row of existing)if(!obj(row.off_data)._macrogoal_plan_item_v1){const k=signature(row);legacy.set(k,(legacy.get(k)??0)+1);}
 return plan.flatMap(pi=>{
  if(ids.has(pi.id))return [];
  const k=signature(pi), used=legacy.get(k)??0;
  if(used){legacy.set(k,used-1);return [];}
  ids.add(pi.id);
  if(![pi.calories,pi.protein,pi.carbs,pi.fats,pi.quantity].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0)||pi.quantity<=0)throw Error('unknown_plan_nutrition');
  return [{
    food_name:pi.food_name,food_brand:pi.brand??null,quantity:pi.quantity,grams:pi.grams??null,
    serving_unit:pi.serving_unit??null,serving_description:pi.serving_description??null,
    calories:pi.calories,protein:pi.protein,carbs:pi.carbs,fats:pi.fats,fiber:pi.fiber??null,
    food_item_id:pi.food_item_id??null,food_id:pi.food_id??null,is_scheduled:true,
    off_data:{...obj(nutritionForReuse(pi.nutrition_snapshot,pi.quantity,pi.grams)),_macrogoal_plan_item_v1:pi.id},
  }];
 });
}

export function resizedPlanFood(item: Plan, factor:number){
 if(!Number.isFinite(factor)||factor<=0)throw Error('invalid_plan_portion');
 const qty=item.quantity*factor;
 const grams=item.grams==null?null:item.grams*factor;
 const snapshot=nutritionForReuse(item.nutrition_snapshot,item.quantity,item.grams,factor);
 const amount=obj(snapshot)._macrogoal_scan_volume_v1;
 const measured=readScannedServingDiary(amount);
 const fields=measured?scannedServingDiaryFields(measured.portion,measured.text,measured.key):null;
 const nutrient=(value:number|null)=>{if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw Error('unknown_plan_nutrition');return value*factor;};
 return {
   quantity:qty,grams,
   serving_description:fields?.serving_description??(grams!==null?Number(grams.toPrecision(8))+' g':
     resizePrintedPlanningPortion(item.serving_description,item.serving_unit,factor)),
   serving_unit:fields?.serving_unit??(grams!==null?'g':item.serving_unit),
   calories:nutrient(item.calories),protein:nutrient(item.protein),carbs:nutrient(item.carbs),fats:nutrient(item.fats),
   fiber:item.fiber==null?null:nutrient(item.fiber),nutrition_snapshot:snapshot,
 };
}
