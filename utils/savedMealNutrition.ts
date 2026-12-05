import { scaleOptionalFiber } from './optionalFiber.ts';
import { nutritionForReuse } from './nutritionContinuity.ts';
import type { Json } from '../lib/supabase/types';

type Saved = {
  food_id: string|null; food_item_id:string|null; food_name:string|null; food_brand:string|null;
  serving_amount:number; servings_count:number; serving_unit:string;
  nutrition_snapshot?:Json|null; calories:number|null; protein:number|null; carbs:number|null; fat:number|null; fiber:number|null;
  food_items?: { name:string;brand:string|null;serving_size:number|null;macros_per:string|null; calories:number|null;protein:number|null;carbs:number|null;fat:number|null;fiber:number|null }|null;
  foods?: { name:string;brand:string|null;serving_amount:number; calories:number;protein:number;carbs:number;fats:number;fiber:number|null }|null;
};
type Amounts={calories:number;protein:number;carbs:number;fats:number;fiber:number|null};
const numeric=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0;

export function savedMealAmounts(item:Saved,multiplier:number):Amounts{
 const {calories,protein,carbs,fat,fiber}=item;
 if(numeric(calories)&&numeric(protein)&&numeric(carbs)&&numeric(fat))
   return {calories:calories*multiplier,protein:protein*multiplier,carbs:carbs*multiplier,fats:fat*multiplier,fiber:scaleOptionalFiber(fiber,multiplier)};
 const fi=item.food_items;const legacy=item.foods;
 const grams=item.serving_amount*item.servings_count*multiplier;
 const source=fi??legacy;
 const serving=fi?(fi.macros_per==='100g'?100:fi.macros_per==='serving'?fi.serving_size:null):legacy?.serving_amount;
 if(source&&serving&&serving>0&&numeric(source.calories)&&numeric(source.protein)&&numeric(source.carbs)&&numeric(fi?fi.fat:legacy?.fats)){
  const ratio=grams/serving;
  return {calories:source.calories*ratio,protein:source.protein*ratio,carbs:source.carbs*ratio,fats:(fi?.fat??legacy?.fats??0)*ratio,fiber:scaleOptionalFiber(source.fiber,ratio)};
 }
 throw Error('unknown_saved_meal_nutrition');
}

export function savedMealDiaryRows(items:readonly Saved[],multiplier=1){
 if(!items.length||!Number.isFinite(multiplier)||multiplier<=0)throw Error('invalid_saved_meal');
 return items.map(item=>{
  const name=item.food_name?.trim()||item.food_items?.name||item.foods?.name;
  const total=item.serving_amount*item.servings_count;
  const quantity=item.servings_count*multiplier;
  const grams=total*multiplier;
  const amounts=savedMealAmounts(item,multiplier);
  if(!name||!item.serving_unit?.trim()||!Number.isFinite(grams)||grams<=0||!Number.isFinite(quantity)||quantity<=0||![amounts.calories,amounts.protein,amounts.carbs,amounts.fats].every(numeric))throw Error('invalid_saved_meal_item');
  return {
    food_id:item.food_id,food_item_id:item.food_item_id,food_name:name,food_brand:item.food_brand??item.food_items?.brand??item.foods?.brand??null,
    quantity,grams,serving_description:quantity+' × '+item.serving_amount+' '+item.serving_unit,
    ...amounts,off_data:nutritionForReuse(item.nutrition_snapshot,item.servings_count,total,multiplier),
  };
 });
}
