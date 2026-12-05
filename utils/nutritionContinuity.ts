import type { Json } from '../lib/supabase/types';
import { DAILY_NUTRIENTS } from './dailyNutrition.ts';
import { readScannedServingDiary,scaleScannedPortion,scannedServingDiaryFields,scanPortionDetailsData } from './scannedMeasuredPortion.ts';
import { readSavedPortion,savedPortionSnapshot } from './catalogSelection.ts';

const object=(x:unknown):Record<string,unknown>|null=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:null;
const keys=new Set([...DAILY_NUTRIENTS.map(n=>n.key),'energy-kcal','proteins','carbohydrates','fat','fiber','vitamin-b3','vitamin-b5','vitamin-b9','sugar','added-sugar']);
const known=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=0;

/** Transfer nutrition facts and serving metadata only. No provider payloads or private Coach notes. */
export function nutritionForReuse(value:unknown, quantity?:number, grams?:number|null, multiplier=1): Json|null {
  const raw=object(value);
  if(!raw)return null;
  if(!Number.isFinite(multiplier)||multiplier<=0)throw Error('invalid_nutrition_multiplier');
  if(Object.hasOwn(raw,'_macrogoal_scan_volume_v1')){
    const entry=readScannedServingDiary(raw._macrogoal_scan_volume_v1);
    if(!entry)throw Error('invalid_saved_measured_nutrition');
    const count=+entry.text*multiplier;
    const text=count.toFixed(12).replace(/\.?0+$/,'');
    const scaled=scaleScannedPortion(entry.portion,text,entry.key);
    const fields=scannedServingDiaryFields(entry.portion,text,entry.key);
    const portion=scanPortionDetailsData(entry.rawPortion)?._macrogoal_measured_portion_v1;
    if(!scaled||!fields||!portion)throw Error('invalid_saved_measured_serving');
    const {serving_description,serving_unit,...consumption}=fields;
    const nutrients=portion.additionalNutrients;
    const clean={...portion,...(nutrients?{additionalNutrients:Object.fromEntries(Object.entries(nutrients).filter(([key])=>keys.has(key)))}:{})};
    return {_macrogoal_scan_volume_v1:{portion:clean,...consumption}};
  }
  const payload:Record<string,Json|undefined>={};
  if(raw._source==='supabase'||raw._macrogoal_catalog_mass_v1==='100g'||raw._source==='usda'&&raw._usda_mass_basis_v1==='100g'){
    const nutriments=Object.entries(object(raw.nutriments)??{}).filter(([key,val])=>key.endsWith('_100g')&&keys.has(key.slice(0,-5))&&known(val));
    if(nutriments.length){
      const usda=raw._source==='usda'&&raw._usda_mass_basis_v1==='100g';
      payload._source=usda?'usda':'supabase';
      if(usda)payload._usda_mass_basis_v1='100g';
      payload.nutriments=Object.fromEntries(nutriments) as Record<string,number>;
    }
  }
  if(quantity!==undefined&&grams!=null){
    const portion=readSavedPortion(raw._macrogoal_selected_portion_v1,quantity,grams);
    const next=portion?savedPortionSnapshot(portion.description,quantity*multiplier,grams*multiplier):null;
    if(next)payload._macrogoal_selected_portion_v1=next;
  }
  return Object.keys(payload).length?payload:null;
}
