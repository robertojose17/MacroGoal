import {reviewedRecipeEvidence} from './recipe-evidence.mjs';
const slots=['breakfast','lunch','dinner','snack'];
const keys=['kcal','protein','carbs','fat'];
const round=n=>Math.round(n*100)/100;
const sum=rows=>Object.fromEntries(keys.map(k=>[k,round(rows.reduce((n,r)=>n+r[k],0))]));
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const https=s=>{try{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}};
const text=(s,n)=>typeof s==='string'&&s.trim()!==''&&s.length<=n;

export function eligibleRecipes(rows,foods,preferences,es){
 if(!Array.isArray(rows))return [];
 const allowed=new Map(foods.map(x=>[x.id,x]));
 const available=rows.flatMap(r=>{
  // These editorial rows are written only after checking the published recipe,
  // measured yield, every ingredient and the right to reuse its exact image.
  if(!r||!uuid.test(r.recipe_id)||!['library','web'].includes(r.origin)||
    !r.reviewed_at||!https(r.source_url)||!https(r.image_url)||!text(r.image_license_reference,2000)||
    !Array.isArray(r.slots)||!r.slots.length||r.slots.some(s=>!slots.includes(s))||
    !Array.isArray(r.ingredients)||!r.ingredients.length||r.ingredients.length>30)return [];
  const canonical=reviewedRecipeEvidence(r);
  if(!canonical)return [];
  const title=(es&&r.title_es)||r.title_en, steps=(es&&r.steps_es?.length&&r.steps_es)||r.steps_en;
  if(!text(title,180)||!Array.isArray(steps)||!steps.length||steps.length>25||steps.some(s=>!text(s,1200)))return [];
  const ingredients=r.ingredients.map(i=>{
    if(!i||i.required_brand||!Number.isInteger(i.fdcId)||!Number.isFinite(i.grams)||i.grams<=0)return null;
    const food=allowed.get(i.fdcId);
    if(!food||i.grams>food.max||(food.requiredAmountBasis&&i.amountBasis!==food.requiredAmountBasis))return null;
    return {food,grams:i.grams};
  });
  if(ingredients.some(i=>!i))return [];
  const tags=new Set(ingredients.flatMap(({food})=>food.tags));
  const score=(preferences.protein_preferences??[]).filter(p=>tags.has(p)).length*2+
    (preferences.recipe_styles??[]).filter(p=>r.styles?.includes(p)).length;
  const perServing=sum(ingredients.map(({food,grams})=>Object.fromEntries(keys.map(k=>[k,food.per100[k]*grams/100]))));
  return [{id:r.recipe_id,canonical,origin:r.origin,photo:r.image_url,title,steps,slots:r.slots,ingredients,perServing,score}];
 });
 const sorted=available.sort((a,b)=>Number(b.origin==='library')-Number(a.origin==='library')||b.score-a.score||a.id.localeCompare(b.id));
 const chosen=new Set(),sources=new Set();
 return sorted.filter(r=>{if(chosen.has(r.id)||sources.has(r.canonical))return false;chosen.add(r.id);sources.add(r.canonical);return true;});
}

export function materializeRecipeWeek(raw,catalog,goal,es=false){
 const byId=new Map(catalog.map(r=>[r.id,r]));
 const target=[goal.daily_calories,goal.protein_g,goal.carbs_g,goal.fats_g];
 if(target.some(x=>!Number.isFinite(x)||x<=0)||!Array.isArray(raw?.days)||raw.days.length!==7)throw Error('incomplete_week');
 const tol=[Math.max(90,target[0]*.075),Math.max(12,target[1]*.12),Math.max(18,target[2]*.12),Math.max(9,target[3]*.14)];
 const signatures=new Set();
 const week=raw.days.map((day,index)=>{
  if(!Array.isArray(day)||day.length!==4)throw Error('incomplete_day');
  const ids=new Set();
  const meals=day.map((choice,i)=>{
   if(!Array.isArray(choice)||choice.length!==2)throw Error('invalid_recipe_choice');
   const [id,multiple]=choice,r=byId.get(id),slot=slots[i];
   if(!r||!r.slots.includes(slot)||ids.has(id)||!Number.isFinite(multiple)||multiple<.5||multiple>2)throw Error('invalid_recipe_choice');
   ids.add(id);
   const ingredients=r.ingredients.map(({food,grams:base})=>{
    const grams=round(base*multiple);
    if(grams<=0||grams>food.max)throw Error('invalid_recipe_portion');
    return {fdcId:food.id,label:es?food.es:food.en,grams,
      ...Object.fromEntries(keys.map(k=>[k,round(food.per100[k]*grams/100)])),
      fiber:food.per100.fiber===null?null:round(food.per100.fiber*grams/100),nutrition_snapshot:food.snapshot};
   });
   const totals=sum(ingredients);
   if(totals.kcal<(slot==='snack'?60:180)||ingredients.reduce((n,r)=>n+r.grams,0)>850)throw Error('implausible_meal');
   return {recipeId:id,photo:r.photo,slot,title:r.title,steps:r.steps,ingredients,totals};
  });
  signatures.add(JSON.stringify([...ids]));
  const totals=sum(meals.map(m=>m.totals));
  if(keys.some((k,i)=>Math.abs(totals[k]-target[i])>tol[i]))throw Error('targets_not_matched');
  return {day:index+1,meals,totals};
 });
 if(signatures.size<3)throw Error('not_varied');
 return week;
}

// Count only structurally distinct menus. Stop at the variety requirement;
// this is not a nutrition pass and cannot approve a recipe or portions.
export function hasMinimumRecipeWeek(catalog){
 const candidates=slots.map(slot=>[...new Set(catalog.filter(r=>
   r.slots.includes(slot)).map(r=>r.id))]).sort((a,b)=>a.length-b.length);
 const used=new Set();
 let menus=0;
 function visit(index){
   if(index===candidates.length){menus++;return menus>=3;}
   for(const id of candidates[index]){
     if(used.has(id))continue;
     used.add(id);
     const enough=visit(index+1);
     used.delete(id);
     if(enough)return true;
   }
   return false;
 }
 return visit(0);
}

// Do not let a model fetch the web, rewrite recipes, or output ingredients/photos.
// A reviewed published web recipe is returned only if the library pool cannot produce a valid week.
export async function chooseRecipeWeek(catalog,goal,es,propose){
 const library=catalog.filter(r=>r.origin==='library');
 for(const pool of [library,...(catalog.length>library.length?[catalog]:[])]){
  if(!hasMinimumRecipeWeek(pool))continue;
  const selections=pool.map(r=>[r.id,r.slots,r.perServing,r.score]);
  for(let attempt=0;attempt<2;attempt++){
   try{
    return materializeRecipeWeek(await propose(selections,attempt),pool,goal,es);
   }catch{/* Keep unpublished when no real recipe selection qualifies. */}
  }
 }
 throw Error('verified_plan_unavailable');
}
