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
export const publicPreview=x=>({previewId:x.previewId,lockedCount:x.lockedCount,firstMeal:publicMeal(x.firstMeal)});
export const publicFull=x=>({previewId:x.previewId,readyToSave:x.readyToSave,plan:{meals:x.plan.meals.map(publicMeal)}});
