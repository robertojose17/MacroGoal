import {reviewedStyleKeys} from './reviewed-style-keys.mjs';
const publicMeal=x=>{
 const matchedStyleKeys=reviewedStyleKeys(x.matchedStyleKeys);
 return {
 slot:x.slot,recipeId:x.recipeId,recipeRevision:x.recipeRevision,displayName:x.displayName,imageUrl:x.imageUrl,
 ...(x.imageIllustrative===true?{imageIllustrative:true}:{}),multiplier:x.multiplier,measuredServingG:x.measuredServingG,
 ...(matchedStyleKeys.length?{matchedStyleKeys}:{}),
 nutrition:{calories:x.nutrition.calories,protein:x.nutrition.protein,carbs:x.nutrition.carbs,fat:x.nutrition.fat,fiber:x.nutrition.fiber},
 };
};
const publicDayTotals=totals=>{
 if(!totals||typeof totals!=='object'||Array.isArray(totals))return undefined;
 const keys=['calories','protein','carbs','fat'];
 if(!keys.every(key=>Object.hasOwn(totals,key)&&Number.isFinite(totals[key])&&totals[key]>=0)||!(totals.calories>0))return undefined;
 return Object.fromEntries(keys.map(key=>[key,totals[key]]));
};
export const publicPreview=x=>{
 const dayTotals=publicDayTotals(x.dayTotals);
 return {previewId:x.previewId,lockedCount:x.lockedCount,firstMeal:publicMeal(x.firstMeal),...(dayTotals?{dayTotals}:{})};
};
export const publicFull=x=>({previewId:x.previewId,readyToSave:x.readyToSave,plan:{meals:x.plan.meals.map(publicMeal)}});
