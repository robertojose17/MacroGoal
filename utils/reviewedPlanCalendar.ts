import {recipeStyleOptions} from './mealPreferenceCompatibility';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const isReviewedPreviewId = (v: unknown): v is string => typeof v === 'string' && uuid.test(v);
const slots = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
type Slot = typeof slots[number];
type StyleKey = typeof recipeStyleOptions[number][0];
const styleKeys = new Set<string>(recipeStyleOptions.map(([key])=>key));
const readMatchedStyles = (value:unknown):StyleKey[] => Array.isArray(value) && value.length <= styleKeys.size
  ? [...new Set(value.filter((key):key is StyleKey=>typeof key==='string'&&styleKeys.has(key)))]
  : [];
type Nutrition = {calories:number;protein:number;carbs:number;fat:number;fiber:number|null};
export type SetupMeal = {
  slot:Slot; recipeId:string; recipeRevision:string; imageUrl:string; displayName:string;
  multiplier:number; nutrition:Nutrition; imageIllustrative?:true; matchedStyleKeys?:StyleKey[];
};
const obj = (v:unknown):v is Record<string,unknown> => !!v && typeof v==='object' && !Array.isArray(v);
const amount = (v:unknown):v is number => typeof v==='number'&&Number.isFinite(v)&&v>=0;
const label = (v:unknown):v is string => typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=200;
const photo = (v:unknown):v is string => {
  if(typeof v!=='string'||v.length>2048)return false;
  try {const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!!u.hostname;}catch{return false;}
};
export function readReviewedMeal(raw:unknown):SetupMeal|null {
  if(!obj(raw)||!slots.includes(raw.slot as Slot)||!isReviewedPreviewId(raw.recipeId)||
    !label(raw.recipeRevision)||!label(raw.displayName)||!photo(raw.imageUrl)||
    !amount(raw.multiplier)||raw.multiplier<=0||!obj(raw.nutrition))return null;
  const {calories,protein,carbs,fat,fiber}=raw.nutrition;
  if(!amount(calories)||!amount(protein)||!amount(carbs)||!amount(fat)||!(fiber===null||amount(fiber)))return null;
  const matchedStyleKeys = readMatchedStyles(raw.matchedStyleKeys);
  return {slot:raw.slot as Slot,recipeId:raw.recipeId,recipeRevision:raw.recipeRevision,
    displayName:raw.displayName,imageUrl:raw.imageUrl,...(raw.imageIllustrative===true?{imageIllustrative:true as const}:{}),multiplier:raw.multiplier,...(matchedStyleKeys.length?{matchedStyleKeys}:{}),nutrition:{calories,protein,carbs,fat,fiber}};
}
export function readReviewedPreview(body:unknown) {
  if(!obj(body)||body.reviewed_daily_contract!==1||body.entrypoint!=='onboarding_preview'||!obj(body.preview)||
    !isReviewedPreviewId(body.preview.previewId)||body.preview.lockedCount!==3)return null;
  const firstMeal=readReviewedMeal(body.preview.firstMeal);
  return firstMeal?.slot==='breakfast'?{id:body.preview.previewId,firstMeal}:null;
}
export function readReviewedDay(body:unknown,preview:string):SetupMeal[]|null {
  if(!isReviewedPreviewId(preview)||!obj(body)||body.reviewed_daily_contract!==1||
    body.previewId!==preview||!obj(body.plan)||!Array.isArray(body.plan.meals)||body.plan.meals.length!==4)return null;
  const meals=body.plan.meals.map(readReviewedMeal);
  if(meals.some((m,i)=>!m||m.slot!==slots[i])||new Set(meals.map(m=>m?.recipeId)).size!==4)return null;
  return meals as SetupMeal[];
}
export function reviewedPlanningRoute(preview:string,mode:'onboarding'|'planning'='onboarding') {
  if(!isReviewedPreviewId(preview))throw Error('invalid_preview_reference');
  return {pathname:'/(tabs)/(home)/reviewed-plan' as const,params:{preview,mode}};
}

export function readCreatedReviewedPlan(body:unknown):string|null {
 if(!obj(body)||body.reviewed_daily_contract!==1||body.entrypoint!=='planning_create'||!isReviewedPreviewId(body.previewId))return null;
 return readReviewedDay(body,body.previewId)?body.previewId:null;
}


export function isReviewWebDeepLink(pathname:string,search:string):boolean {
 if(pathname!=='/reviewed-plan')return false;
 const params=new URLSearchParams(search);
 const ids=params.getAll('preview'),modes=params.getAll('mode');
 return ids.length===1&&modes.length===1&&isReviewedPreviewId(ids[0])&&
  (modes[0]==='onboarding'||modes[0]==='planning')&&[...params.keys()].every(key=>key==='preview'||key==='mode');
}
