import { scaleNutritionPanel, summarizeNutritionPanels } from './nutrition-portion-exact.mjs';
import { referenceRows } from './menuUsdaReference.mjs';
import { parseRecipeMeasure } from './recipeVerification.mjs';
const canonical=s=>String(s??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const profiles=new Map(referenceRows.map(x=>[x.id,x]));
const keys=['kcal','protein','carbs','fat','fiber'];
const round=(n,p=1)=>Math.round(n*10**p)/10**p;
const maxMeals=['breakfast','lunch','dinner','snack'];
const factors={g:1,kg:1000,oz:28.349523125,lb:453.59237};
const ingredientMatches=(ref,name)=>[ref.en,ref.es,ref.source_name,...ref.aliases].some(n=>canonical(n)===canonical(name));
export const reviewedIngredientChoices=referenceRows.map(x=>x.id+' | '+x.en+' | '+x.es+' | '+x.min+'-'+x.max+'g | '+['kcal','protein','carbs','fat'].map(k=>x.per100[k]).join('/')).join('\n');
function resolve(id,name){
  if(typeof id!=='string' || typeof name!=='string')return null;
  const ref=profiles.get(id);
  return ref && ingredientMatches(ref,name) ? ref : null;
}
function scaled(ref,g){
  return scaleNutritionPanel(ref.per100,100,'g',g,'g');
}
function totals(list,servings=1){
  if(!list.length)return {};
  return Object.fromEntries(Object.entries(summarizeNutritionPanels(list,servings))
    .map(([key,{value}])=>[key,value===null?null:round(value,2)]));
}
const output=(n)=>({...n,calories:n.kcal,fats:n.fat});
const databaseNutrientKeys={kcal:'energy-kcal',protein:'proteins',carbs:'carbohydrates',fat:'fat',fiber:'fiber',
  sodium_mg:'sodium',calcium_mg:'calcium',iron_mg:'iron',potassium_mg:'potassium',magnesium_mg:'magnesium',
  phosphorus_mg:'phosphorus',zinc_mg:'zinc',selenium_mcg:'selenium',vitamin_a_mcg:'vitamin-a',
  vitamin_c_mg:'vitamin-c',vitamin_d_mcg:'vitamin-d',vitamin_e_mg:'vitamin-e',vitamin_k_mcg:'vitamin-k',
  folate_mcg:'folate',vitamin_b12_mcg:'vitamin-b12',cholesterol_mg:'cholesterol',saturated_fat_g:'saturated-fat',sugar_g:'sugars'};
function massSnapshot(ref) {
  return {_source:'usda',_usda_mass_basis_v1:'100g',nutriments:Object.fromEntries(Object.entries(ref.per100)
    .filter(([k,v])=>databaseNutrientKeys[k]&&Number.isFinite(v)).map(([k,v])=>[databaseNutrientKeys[k]+'_100g',v/(k.endsWith('_mcg')?1000000:k.endsWith('_mg')?1000:1)]))};
}
export function mealReplacementSlot(messages){
  if(!Array.isArray(messages))return null;
  const final=messages.filter(x=>x?.role==='user').at(-1)?.content;
  return typeof final==='string' ? (final.match(/^REPLACE_MEAL: Replace the (breakfast|lunch|dinner|snack) meal with something different\. User preference:/)?.[1]??null) : null;
}

const animalFlesh=new Set(['171534','172851','174028','168250','175168','175177']);
const eggs=new Set(['172183','171287','173424','172187']);
const dairy=new Set(['170894','173414','171269','170872']);
const wheat=new Set(['168928','168910','172688','172689','2707825']);
const nuts=new Set(['170567','170187','172470']);
function avoidProfile(ref,restrictions){
  const r=(Array.isArray(restrictions)?restrictions:[]).map(canonical);
  return (r.includes('vegetarian')&&animalFlesh.has(ref.id))
    ||(r.includes('vegan')&&(animalFlesh.has(ref.id)||eggs.has(ref.id)||dairy.has(ref.id)||ref.id==='169640'))
    ||(r.includes('dairy free')&&dairy.has(ref.id))
    ||(r.includes('gluten free')&&wheat.has(ref.id))
    ||(r.includes('nut free')&&nuts.has(ref.id))
    ||(r.includes('halal')&&(animalFlesh.has(ref.id)||ref.id==='173414'));
}
export function ingredientChoicesFor(restrictions) {
  return reviewedIngredientChoices.split('\n').filter(line=>!avoidProfile(profiles.get(line.split(' | ')[0]),restrictions)).join('\n');
}
const goalMap=[['kcal','daily_calories',100],['protein','daily_protein',10],['carbs','daily_carbs',15],['fat','daily_fats',10]];
function fitMass(rows,goals) {
  const deltas=goalMap.map(([k,g])=>rows.reduce((sum,{ref,g:mass})=>sum+ref.per100[k]*mass/100,0)-goals[g]);
  const loss=(values)=>values.reduce((sum,d,i)=>sum+(d/goalMap[i][2])**2,0);
  const meets=values=>values.every((d,i)=>Math.abs(d)<=goalMap[i][2]-.02);
  if(meets(deltas))return;
  for(const r of rows)r.original=r.g;
  for(let loop=0;loop<50;loop++){
    let delta=0;
    for(const row of rows){
      const coefficients=goalMap.map(([k])=>row.ref.per100[k]/100);
      const score=(d)=>loss(deltas.map((v,i)=>v+coefficients[i]*d)) + .06*((row.g+d-row.original)/row.original)**2;
      const denom=coefficients.reduce((s,v,i)=>s+(v/goalMap[i][2])**2,.06/row.original**2);
      const num=coefficients.reduce((s,v,i)=>s+v*deltas[i]/goalMap[i][2]**2,.06*(row.g-row.original)/row.original**2);
      const low=Math.max(row.ref.min,Math.ceil(row.original*.55)), high=Math.min(row.ref.max,Math.floor(row.original*1.85));
      if(low>high)continue;
      const change=Math.max(low,Math.min(high,Math.round(row.g-num/denom)))-row.g;
      if(change&&score(change)<score(0)){
        row.g+=change;delta+=Math.abs(change);
        for(let i=0;i<deltas.length;i++)deltas[i]+=coefficients[i]*change;
      }
    }
    if(meets(deltas)||!delta)break;
  }
}
/** @param {any} raw @param {any} goals @param {{language?:string,replace?:string|null,restrictions?:any,fit?:boolean}} [options] */
export function verifyGeneratedMenu(raw,goals,{language='en',replace=null,restrictions=[],fit=false}={}){
  const slots=replace?(maxMeals.includes(replace)?[replace]:[]):maxMeals;
  if(!slots.length||!raw||typeof raw!=='object')return null;
  if(!replace&&(!goals||goalMap.some(([,k])=>!Number.isFinite(goals[k])||goals[k]<0)))return null;
  const rows=[];
  for(const slot of slots){
    const group=raw[slot];
    if(!group||!Array.isArray(group.items)||group.items.length<1||group.items.length>12)return null;
    for(const it of group.items){
      const ref=resolve(it?.usda_fdc_id,it?.name);
      const grams=it?.serving_size;
      if(!ref||it.brand||it.serving_unit!=='g'||!Number.isFinite(grams)||grams<ref.min||grams>ref.max||avoidProfile(ref,restrictions))return null;
      if(!keys.slice(0,4).every(k=>Number.isFinite(ref.per100[k])&&ref.per100[k]>=0))return null;
      rows.push({ref,g:grams,slot});
    }
  }
  if(fit&&!replace)fitMass(rows,goals);
  const result={};const ingredients=[];
  for(const slot of slots){
    const items=rows.filter(row=>row.slot===slot).map(({ref,g})=>{
      const n=scaled(ref,g);
      ingredients.push(n);
      return {name:ref[language==='es'?'es':'en'],brand:null,serving_unit:'g',serving_size:g,
        calories:round(n.kcal,2),protein:round(n.protein,2),carbs:round(n.carbs,2),fats:round(n.fat,2),
        fiber:n.fiber==null?null:round(n.fiber,2),nutrition_snapshot:massSnapshot(ref)};
    });
    result[slot]={meal_name:items.map(i=>i.name).join(' · ').slice(0,240),items};
  }
  const nutrition=totals(ingredients);
  if(replace)return {plan:result,totals:output(nutrition),validation:null};
  const distances=Object.fromEntries(goalMap.map(([k,g,limit])=>[k,{difference:round(nutrition[k]-goals[g],2),limit}]));
  return {plan:result,totals:output(nutrition),distances,validation:Object.values(distances).every(x=>Math.abs(x.difference)<=x.limit)};
}

export function verifyProposedRecipe(recipe, restrictions=[]){
  const count=recipe?.servings;
  if(!Number.isSafeInteger(count)||count<1||count>24||!Array.isArray(recipe.ingredients)||recipe.ingredients.length<1||recipe.ingredients.length>22)return null;
  const components=[];
  for(const it of recipe.ingredients){
    const ref=resolve(it?.usda_fdc_id,it?.name);const m=parseRecipeMeasure(it?.amount);
    const grams=m&&Object.hasOwn(factors,m.unit)?m.quantity*factors[m.unit]:null;
    if(!ref||avoidProfile(ref,restrictions)||it.brand||!Number.isFinite(grams)||grams<=0||grams/count>ref.max)return null;
    const n=scaled(ref,grams);
    components.push({n,row:{name:it.name,amount:it.amount,grams:round(grams,4),usda_fdc_id:Number(ref.id),...output(totals([n]))}});
  }
  const n=totals(components.map(x=>x.n),count);
  return {...recipe,ingredients:components.map(x=>x.row),calories_per_serving:n.kcal,protein_per_serving:n.protein,
    carbs_per_serving:n.carbs,fat_per_serving:n.fat,fiber_per_serving:n.fiber??null,nutrition_snapshot:output(n)};
}
