import refs from './weeklyMenuReferences.json';
import {isPlanningDate,planningDateDisplay,planningWeekDates} from './planningCalendar';

type Id=keyof typeof refs;
type Amount=readonly [Id,number];
type MealType='breakfast'|'lunch'|'dinner'|'snack';
const meals:readonly MealType[]=['breakfast','lunch','dinner','snack'];
const menus:readonly (readonly (readonly Amount[])[])[]=[
  [[['173424',100],['172689',60],['171711',100]],
   [['171534',160],['169704',200],['169967',150],['171705',70]],
   [['175168',140],['168483',220],['170394',120]],
   [['170894',210],['173944',120],['170567',30]]],
  [[['172187',140],['172689',65],['171688',140]],
   [['172851',150],['168917',210],['170394',150],['171705',75]],
   [['171534',145],['170093',230],['169967',130]],
   [['170894',225],['167762',160],['170567',30]]],
  [[['173424',100],['172689',65],['167762',150]],
   [['173735',140],['168878',170],['171534',115],['171705',75]],
   [['174028',150],['168910',210],['169247',100],['173757',90]],
   [['170894',210],['171688',140],['170567',20]]],
];
// Deliberate meal-prep repeats, not a fallback for missing or malformed dates.
const indices=[0,0,0,1,1,2,2] as const;
const micros:Record<string,string>={
  vitamin_c_mg:'vitamin-c', vitamin_k_mcg:'vitamin-k', sugar_g:'sugars', vitamin_e_mg:'vitamin-e',
  folate_mcg:'folate', vitamin_b12_mcg:'vitamin-b12', iron_mg:'iron', magnesium_mg:'magnesium',
  phosphorus_mg:'phosphorus', sodium_mg:'sodium', calcium_mg:'calcium', potassium_mg:'potassium',
  zinc_mg:'zinc', selenium_mcg:'selenium', cholesterol_mg:'cholesterol', saturated_fat_g:'saturated-fat',
  vitamin_d_mcg:'vitamin-d', vitamin_a_mcg:'vitamin-a',
};
export function buildStarterWeek(dates:readonly string[],es=false){
  if(dates.length!==7||dates.some(d=>!isPlanningDate(d))||
    !planningWeekDates(0,planningDateDisplay(dates[0])).every((date,i)=>date===dates[i]))throw Error('weekly_preview_missing_days');
  return dates.map((date,day)=>{
    const menu=menus[indices[day]];
    if(!menu||menu.length!==meals.length||menu.some(m=>!m.length))throw Error('weekly_preview_missing_days');
    const items=menu.flatMap((items,slot)=>items.map(([id,grams])=>{
      const ref=refs[id]; const n=ref?.per100;
      if(!n||!Number.isFinite(grams)||grams<=0||![n.kcal,n.protein,n.carbs,n.fat].every(v=>Number.isFinite(v)&&v>=0))throw Error('weekly_preview_unknown_nutrition');
      const scale=grams/100;
      const nutriments:Record<string,number>={
        'energy-kcal_100g':n.kcal, proteins_100g:n.protein, carbohydrates_100g:n.carbs, fat_100g:n.fat,
      };
      if(n.fiber!=null)nutriments.fiber_100g=n.fiber;
      for(const [key,value] of Object.entries(n)){
        // OFF-style mass nutrients in the snapshot are grams, including micro quantities.
        if(micros[key]&&Number.isFinite(value))nutriments[micros[key]+'_100g']=value/(key.endsWith('_mcg')?1e6:key.endsWith('_mg')?1e3:1);
      }
      return {date,meal_type:meals[slot],food_name:es?ref.es:ref.en,quantity:1,grams,serving_unit:'g',
        serving_description:grams+' g',calories:n.kcal*scale,protein:n.protein*scale,carbs:n.carbs*scale,
        fats:n.fat*scale,fiber:n.fiber==null?null:n.fiber*scale,nutrition_snapshot:{nutriments}};
    }));
    const totals=items.reduce((sum,row)=>({
      kcal:sum.kcal+row.calories, protein:sum.protein+row.protein,
      carbs:sum.carbs+row.carbs, fats:sum.fats+row.fats,
    }),{kcal:0,protein:0,carbs:0,fats:0});
    return {date,items,totals};
  });
}
export function starterWeekConflicts(
  dates:readonly string[], existing:readonly {date:string;meal_plan_id:string}[], ownPlan:string|null
){
  return dates.filter(date=>existing.some(row=>row.date===date&&row.meal_plan_id!==ownPlan));
}
