import { readScannedServingDiary, scaleScannedPortion, type MeasuredNutrients } from './scannedMeasuredPortion.ts';

type Unit = 'g' | 'mg' | 'mcg';
type Group = 'extendedMacros' | 'vitaminsLabel' | 'mineralsLabel';
type Spec = { key: string; group: Group; en: string; es: string; unit: Unit; columns: readonly string[] };

const row = (group: Group, key: string, en: string, es: string, unit: Unit, ...columns: string[]): Spec => ({key,group,en,es,unit,columns});
const e = 'extendedMacros', v = 'vitaminsLabel', m = 'mineralsLabel';

export const DAILY_NUTRIENTS = [
  row(e,'sugars','Total sugars','Azúcares totales','g','sugar_g','sugar'),
  row(e,'added-sugars','Added sugars','Azúcares añadidos','g','added_sugar_g','added_sugars'),
  row(e,'sugar-alcohols','Sugar alcohols','Polialcoholes','g','sugar_alcohols'),
  row(e,'starch','Starch','Almidón','g','starch'),
  row(e,'salt','Salt','Sal','g'),
  row(e,'sodium','Sodium','Sodio','mg','sodium_mg'),
  row(e,'saturated-fat','Saturated fat','Grasa saturada','g','saturated_fat_g','saturated_fat'),
  row(e,'trans-fat','Trans fat','Grasa trans','g','trans_fat_g','trans_fat'),
  row(e,'monounsaturated-fat','Monounsaturated fat','Grasa monoinsaturada','g','monounsaturated_fat_g','monounsaturated_fat'),
  row(e,'polyunsaturated-fat','Polyunsaturated fat','Grasa poliinsaturada','g','polyunsaturated_fat_g','polyunsaturated_fat'),
  row(e,'cholesterol','Cholesterol','Colesterol','mg','cholesterol_mg'),
  row(e,'soluble-fiber','Soluble fiber','Fibra soluble','g','soluble_fiber_g','soluble_fiber'),
  row(e,'insoluble-fiber','Insoluble fiber','Fibra insoluble','g','insoluble_fiber_g','insoluble_fiber'),
  row(e,'omega-3-fat','Omega-3 fat','Grasa omega-3','g'),
  row(e,'omega-6-fat','Omega-6 fat','Grasa omega-6','g'),
  row(e,'fructose','Fructose','Fructosa','g'),
  row(e,'glucose','Glucose','Glucosa','g'),
  row(e,'lactose','Lactose','Lactosa','g'),
  row(e,'sucrose','Sucrose','Sacarosa','g'),
  row(e,'caffeine','Caffeine','Cafeína','mg'),
  row(e,'water','Water','Agua','g','water_g'),
  row(e,'alcohol','Alcohol','Alcohol','g','alcohol_g'),
  row(v,'vitamin-a','Vitamin A','Vitamina A','mcg','vitamin_a_mcg'),
  row(v,'vitamin-c','Vitamin C','Vitamina C','mg','vitamin_c_mg'),
  row(v,'vitamin-d','Vitamin D','Vitamina D','mcg','vitamin_d_mcg'),
  row(v,'vitamin-e','Vitamin E','Vitamina E','mg','vitamin_e_mg'),
  row(v,'vitamin-k','Vitamin K','Vitamina K','mcg','vitamin_k_mcg'),
  row(v,'vitamin-b1','Vitamin B1','Vitamina B1','mg','vitamin_b1_mg'),
  row(v,'vitamin-b2','Vitamin B2','Vitamina B2','mg','vitamin_b2_mg'),
  row(v,'vitamin-pp','Vitamin B3','Vitamina B3','mg','vitamin_b3_mg'),
  row(v,'pantothenic-acid','Vitamin B5','Vitamina B5','mg','pantothenic_acid_mg'),
  row(v,'vitamin-b6','Vitamin B6','Vitamina B6','mg','vitamin_b6_mg'),
  row(v,'biotin','Biotin (B7)','Biotina (B7)','mcg','biotin_mcg'),
  row(v,'folate','Folate (B9)','Folato (B9)','mcg','folate_mcg'),
  row(v,'vitamin-b12','Vitamin B12','Vitamina B12','mcg','vitamin_b12_mcg'),
  row(v,'choline','Choline','Colina','mg','choline_mg'),
  row(m,'calcium','Calcium','Calcio','mg','calcium_mg'),
  row(m,'iron','Iron','Hierro','mg','iron_mg'),
  row(m,'potassium','Potassium','Potasio','mg','potassium_mg'),
  row(m,'magnesium','Magnesium','Magnesio','mg','magnesium_mg'),
  row(m,'phosphorus','Phosphorus','Fósforo','mg','phosphorus_mg'),
  row(m,'zinc','Zinc','Zinc','mg','zinc_mg'),
  row(m,'copper','Copper','Cobre','mg','copper_mg'),
  row(m,'manganese','Manganese','Manganeso','mg','manganese_mg'),
  row(m,'selenium','Selenium','Selenio','mcg','selenium_mcg'),
  row(m,'chromium','Chromium','Cromo','mcg','chromium_mcg'),
  row(m,'iodine','Iodine','Yodo','mcg','iodine_mcg'),
  row(m,'chloride','Chloride','Cloruro','mg'),
  row(m,'molybdenum','Molybdenum','Molibdeno','mcg'),
] as const;

const aliases: Record<string, string[]> = {
  'vitamin-pp':['vitamin-b3'], 'pantothenic-acid':['vitamin-b5'], folate:['vitamin-b9'],
  'added-sugars':['added-sugar'], sugars:['sugar'],
};
const num = (x: unknown) => {
  if (typeof x !== 'number' && !(typeof x === 'string' && /^\d+(?:\.\d+)?$/.test(x.trim()))) return undefined;
  const value = Number(x);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
};
const record = (x: unknown): Record<string, unknown> | undefined =>
  x !== null && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : undefined;

export const DAILY_NUTRITION_SELECT = 'meal_items(id,grams,is_scheduled,logged_nutriments:off_data->nutriments,logged_source:off_data->>_source,logged_usda_basis:off_data->>_usda_mass_basis_v1,measured:off_data->_macrogoal_scan_volume_v1,food_items!meal_items_food_item_id_fkey(macros_per,serving_size,serving_unit,nutriments,' +
  [...new Set(DAILY_NUTRIENTS.flatMap(n => n.columns))].join(',') + '))';

type Item = { id?: string; grams?: unknown; is_scheduled?: boolean | null; logged_nutriments?: unknown;
  logged_source?: unknown; logged_usda_basis?: unknown; measured?: unknown; food_items?: unknown };
type Meal = { meal_items?: Item[] | null };
export type DailyNutritionRow = Spec & { amount: number; known: number; catalog: number };
export type DailyNutrition = { foods: number; rows: DailyNutritionRow[] };

const multiplier: Record<Unit, number> = {g:1,mg:1000,mcg:1000000};
export function normalizedValue(nutrients: Record<string, unknown> | undefined, nutrient: Spec, grams: number) {
  if (!nutrients) return undefined;
  for (const key of [nutrient.key,...(aliases[nutrient.key] ?? [])]) {
    const value = num(nutrients[key+'_100g']);
    if (value !== undefined) return (value * multiplier[nutrient.unit]) * (grams / 100);
  }
}

/** Use a portion multiple from the printed measurement, not an inferred weight. */
export function measuredValue(rows: MeasuredNutrients | undefined, nutrient: Spec, servings: number) {
  if (!rows || !Number.isFinite(servings) || servings <= 0) return undefined;
  const row = rows[nutrient.key];
  if (row === undefined) return undefined;
  const value = row.amount * (multiplier[nutrient.unit] / multiplier[row.unit]) * servings;
  return Number.isFinite(value) ? value : undefined;
}

function catalogValue(item:Record<string,unknown>,nutrient:Spec,grams:number) {
  const isGram=/^(?:g|gram|grams)$/i.test(String(item.serving_unit??'').trim());
  if(/^(?:ml|milliliters?|l|liters?|fl[ .]*oz)$/i.test(String(item.serving_unit??'').trim()))return undefined;
  const basis=item.macros_per==='100g' ? 100 : item.macros_per==='serving'&&isGram ? num(item.serving_size) : undefined;
  if(!basis)return undefined;
  for(const col of nutrient.columns){
    const amount=num(item[col]);
    if(amount!==undefined)return amount*(grams/basis);
  }
  if(isGram||!item.serving_unit)return normalizedValue(record(item.nutriments),nutrient,grams);
}
export function catalogPer100Nutrition(item:Record<string,unknown>):Record<string,number>{
  return Object.fromEntries(DAILY_NUTRIENTS.flatMap(n=>{
    const amount=catalogValue(item,n,100);
    return amount===undefined||!Number.isFinite(amount)?[]:[[n.key+'_100g',amount/multiplier[n.unit]]];
  }));
}

export function sumDailyNutrition(meals: readonly Meal[]): DailyNutrition {
  const entries = new Map<string,Item>();
  for (const meal of meals) for (const item of meal.meal_items ?? []) {
    if (item.id && item.is_scheduled !== true) entries.set(item.id,item);
  }
  const measuredEntries = new Map([...entries].map(([id, entry]) => {
    const saved = readScannedServingDiary(entry.measured);
    return [id, saved ? { rows: saved.portion.additionalNutrients, servings: scaleScannedPortion(saved.portion,saved.text,saved.key)?.quantity ?? 0 } : null] as const;
  }));
  const rows: DailyNutritionRow[] = [];
  for (const nutrient of DAILY_NUTRIENTS) {
    let amount = 0, known = 0, catalog = 0;
    for (const entry of entries.values()) {
      const grams = num(entry.grams);
      if (entry.measured != null) {
        const measured = entry.id ? measuredEntries.get(entry.id) : null;
        const value = measured ? measuredValue(measured.rows,nutrient,measured.servings) : undefined;
        if (value !== undefined && Number.isFinite(amount + value)) { amount += value; known++; }
        continue; // a volume is not a mass
      }
      if (!grams) continue;
      // Logged USDA/canonical search payloads keep the original gram-normalized snapshot.
      let found = (entry.logged_source==='supabase'||(entry.logged_source==='usda'&&entry.logged_usda_basis==='100g'))
        ? normalizedValue(record(entry.logged_nutriments),nutrient,grams)
        : undefined;
      let fromCatalog = false;
      if (found === undefined) {
        const item = record(entry.food_items);
        if (item) found=catalogValue(item,nutrient,grams);
        fromCatalog = true;
      }
      if (found !== undefined && Number.isFinite(found) && Number.isFinite(amount + found)) {
        amount += found; known++; if (fromCatalog) catalog++;
      }
    }
    if (known) rows.push({...nutrient,amount,known,catalog});
  }
  return {foods:entries.size,rows};
}
