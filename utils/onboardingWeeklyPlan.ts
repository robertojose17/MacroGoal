import type {RecipeResult} from '@/hooks/useRecipeFinder';
import {makeManualPlanRecipe} from '@/utils/manualPlanRecipe';
import type {Json} from '@/lib/supabase/types';

type Totals={kcal:number;protein:number;carbs:number;fat:number};
type VisibleMeal={title:string;totals:Totals;grams:number;ingredients:{label:string;grams:number}[];steps:string[]};
type Item={fdcId:number;label:string;grams:number;kcal:number;protein:number;carbs:number;fat:number;fiber:number|null;nutrition_snapshot:Json};
type Meal={recipeId?:string;photo?:string;slot:'breakfast'|'lunch'|'dinner'|'snack';title:string;steps:string[];ingredients:Item[];totals:Totals};
type Day={day:number;meals:Meal[];totals:Totals};
export type WeeklyPlanPreview={id:string;meal:VisibleMeal;photo:string|null;unlocked:boolean;lockedCount:number;
  days?:Day[];created?:string;goal?:Json};
export function prepareOnboardingWeekSave(preview:WeeklyPlanPreview,es:boolean){
  if(!preview.unlocked||preview.days?.length!==7||!preview.created||!preview.goal)throw Error('week_not_unlocked');
  const monday=new Date(preview.created);
  if(!Number.isFinite(monday.valueOf()))throw Error('invalid_week');
  const day=monday.getUTCDay();
  if(day!==1)monday.setUTCDate(monday.getUTCDate()+(8-day)%7);
  const dates=Array.from({length:7},(_,i)=>{
    const d=new Date(monday);d.setUTCDate(d.getUTCDate()+i);return d.toISOString().slice(0,10);
  });
  return {
    name:es?'Mi plan semanal personalizado':'My Personalized Weekly Plan',
    dates,
    items:preview.days.flatMap(({meals},index)=>meals.map(m=>{
      const r:RecipeResult={
        id:m.recipeId??(preview.id+'-'+(index+1)+'-'+m.slot),name:m.title,description:'',
        image_url:m.photo??null,source_name:'',source_url:null,prep_time_minutes:null,servings:1,
        calories_per_serving:m.totals.kcal,protein_per_serving:m.totals.protein,carbs_per_serving:m.totals.carbs,
        fat_per_serving:m.totals.fat,fiber_per_serving:m.ingredients.every(i=>i.fiber!==null)?
          m.ingredients.reduce((s,i)=>s+(i.fiber??0),0):null,diary_nutrition_complete:true,
        ingredients:m.ingredients.map(i=>({name:i.label,amount:i.grams+' g',calories:i.kcal,protein:i.protein,carbs:i.carbs,fat:i.fat,
          fiber:i.fiber,usda_fdc_id:i.fdcId,nutrition_snapshot:i.nutrition_snapshot})),
        instructions:m.steps,reviews:[],tags:[],
      };
      return {...makeManualPlanRecipe(r,1,es?'1 porción':'1 serving'),date:dates[index],meal_type:m.slot};
    })),
  };
}
