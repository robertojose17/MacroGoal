// Measured scanner nutrition is per printed serving. Never assume a density.
export type MeasuredNutrient = { amount: number; unit: 'g' | 'mg' | 'mcg' };
export type MeasuredNutrients = Record<string, MeasuredNutrient>;
export type ScanMeasure = { amount: number; unit: string };
export type ScannedPortion = {
  name: string; brand: string; label: string; basis: ScanMeasure;
  calories: number; protein: number; carbs: number; fat: number; fiber: number | null; additionalNutrients?: MeasuredNutrients;
};
const record = (input: unknown): Record<string, unknown> | null =>
  input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : null;
const number = (input: unknown, max: number): input is number =>
  typeof input === 'number' && Number.isFinite(input) && input >= 0 && input <= max;
const measuredAmount = (input: unknown): input is number => number(input, 10000) && input > 0;
function label(input: unknown, max: number): string {
  return typeof input === 'string' && input.trim().length <= max ? input.trim() : '';
}
function parseMeasuredNutrients(input: unknown): MeasuredNutrients | undefined {
  const rows = record(input);
  if (!rows || Object.keys(rows).length > 64) return;
  const valid: MeasuredNutrients = {};
  for (const [key, value] of Object.entries(rows)) {
    const row = record(value);
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(key) || key.length > 48 || !row || !number(row.amount, 1000000)) continue;
    if (row.unit === 'g' || row.unit === 'mg' || row.unit === 'mcg') valid[key] = { amount: row.amount, unit: row.unit };
  }
  return Object.keys(valid).length ? valid : undefined;
}
export function parseScannedPortion(input: unknown): ScannedPortion | null {
  const row = record(input);
  if (!row) return null;
  const { calories, protein, carbs, fat, fiber } = row;
  if (!number(calories, 100000) || !number(protein, 100000) || !number(carbs, 100000) ||
      !number(fat, 100000) || (fiber != null && !number(fiber, 100000))) return null;
  const name = label(row.name, 160), declared = label(row.label, 160);
  if (!name || !declared) return null;
  let basis: ScanMeasure;
  if (row.measure == null && measuredAmount(row.ml)) {
    basis = { amount: row.ml, unit: 'mL' };
  } else if (row.ml == null) {
    const measure = record(row.measure);
    const unit = label(measure?.unit, 40);
    if (!measure || !measuredAmount(measure.amount) ||
        !/^[\p{L}][\p{L}\p{M} .'-]*$/u.test(unit) ||
        /^(?:g|grams?|gramos?|servings?|porci[oó]n(?:es)?)$/i.test(unit)) return null;
    basis = { amount: measure.amount, unit };
  } else return null;
  const additionalNutrients = parseMeasuredNutrients(row.additionalNutrients);
  return { name, brand:label(row.brand,100), label:declared, basis, calories, protein, carbs, fat, fiber:fiber ?? null, ...(additionalNutrients ? {additionalNutrients} : {}) };
}
export type ScannedServingKey = 'serving' | 'measure' | 'tbsp' | 'tsp' | 'cup' | 'fl-oz' | 'grams' | 'weight-oz';
type ScannedServingOption = {key: ScannedServingKey; label: string; amountPerUnit: number; gramsPerUnit: number};
const dimension = (unit: string) => unit.toLowerCase().replace(/[. ]/g, '');
/** Use only an unambiguous mass printed alongside the same serving volume. Never use package net weight. */
function printedServingGrams(portion: ScannedPortion): number | null {
  if (dimension(portion.basis.unit) !== 'ml') return null;
  // A single terminal parenthetical pair, e.g. "2 Tbsp. (30 mL / 36 g)".
  const match = portion.label.match(/^[^()]+\(\s*(\d+(?:[.,]\d+)?)\s*mL\s*[/,;]\s*(\d+(?:[.,]\d+)?)\s*g\s*\)$/i);
  if (!match) return null;
  const ml = Number(match[1].replace(',', '.')), grams = Number(match[2].replace(',', '.'));
  return ml === portion.basis.amount && measuredAmount(grams) ? grams : null;
}

/** Household measuring units use the US Nutrition Facts convention (21 CFR 101.9(b)(5)(viii)). */
export function scannedServingOptions(portion: ScannedPortion, spanish = false): ScannedServingOption[] {
  const servingMass = printedServingGrams(portion);
  const perBasis = servingMass === null ? 0 : servingMass / portion.basis.amount;
  const isVolume = dimension(portion.basis.unit) === 'ml';
  const options: ScannedServingOption[] = [
    {key:'serving', label:portion.label, amountPerUnit:portion.basis.amount, gramsPerUnit:servingMass ?? 0},
    {key:'measure', label:isVolume ? 'mL' : portion.basis.unit, amountPerUnit:1, gramsPerUnit:perBasis},
  ];
  if (isVolume) {
    const volumeOptions: [ScannedServingKey, string, number][] = [
      ['tbsp', spanish ? 'Cucharada (cda)' : 'Tablespoon (tbsp)', 15],
      ['tsp', spanish ? 'Cucharadita (cdta)' : 'Teaspoon (tsp)', 5],
      ['cup', spanish ? 'Taza' : 'Cup', 240],
      ['fl-oz', spanish ? 'Onza líquida (fl oz)' : 'Fluid ounce (fl oz)', 30],
    ];
    options.push(...volumeOptions.map(([key, label, amountPerUnit]) => ({
      key, label, amountPerUnit, gramsPerUnit:perBasis * amountPerUnit,
    })));
  }
  if (servingMass !== null) options.push(
    {key:'grams', label:spanish ? 'Gramo (g)' : 'Gram (g)', amountPerUnit:1 / perBasis, gramsPerUnit:1},
    {key:'weight-oz', label:spanish ? 'Onza de peso (oz)' : 'Ounce by weight (oz)', amountPerUnit:28.349523125 / perBasis, gramsPerUnit:28.349523125},
  );
  return options;
}

const inputAmount = (text: string): number | null => {
  const raw=text.trim();
  if (!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(raw)) return null;
  const n=Number(raw.replace(',','.'));
  return measuredAmount(n) ? n : null;
};
export function scaleScannedPortion(portion: ScannedPortion, text: string, input: ScannedServingKey) {
  const entered=inputAmount(text);
  const option=scannedServingOptions(portion).find(x=>x.key===input);
  if (entered===null || !option) return null;
  const amount=entered*option.amountPerUnit;
  if (!measuredAmount(amount)) return null;
  const quantity=amount/portion.basis.amount;
  const isMassInput = input==='grams'||input==='weight-oz';
  const mass=printedServingGrams(portion);
  const grams=mass===null ? null : isMassInput ? entered*option.gramsPerUnit : quantity*mass;
  // Preserve the selected precision for whole grams; do not create invalid database values.
  if (grams!==null&&(!Number.isFinite(grams)||grams<=0)) return null;
  const scaled={calories:portion.calories*quantity,protein:portion.protein*quantity,
    carbs:portion.carbs*quantity,fats:portion.fat*quantity,fiber:portion.fiber==null?null:portion.fiber*quantity};
  if (!Object.values(scaled).every(x=>x===null||number(x,100000))) return null;
  return { amount, unit:portion.basis.unit, quantity, grams, ...scaled };
}

/** Switch units without reinterpreting the old number as the newly selected unit. */
export function convertScannedServingAmount(portion:ScannedPortion, text:string, from:ScannedServingKey, to:ScannedServingKey) {
  const source=scaleScannedPortion(portion,text,from), target=scannedServingOptions(portion).find(x=>x.key===to);
  if (!source || !target) return null;
  const count=source.amount/target.amountPerUnit;
  if (!measuredAmount(count)) return null;
  const rounded=count.toFixed(12).replace(/\.?0+$/, '');
  return inputAmount(rounded) !== null ? rounded : null;
}
const diaryUnit: Partial<Record<ScannedServingKey,string>> = {
  tbsp:'tbsp', tsp:'tsp', cup:'cup', 'fl-oz':'fl oz', grams:'g', 'weight-oz':'oz',
};
/** Maintain the old basis fields while keeping the newly chosen unit visible in the diary. */
export function scannedServingDiaryFields(portion:ScannedPortion, text:string, input:ScannedServingKey) {
  const values=scaleScannedPortion(portion,text,input), count=inputAmount(text);
  if (!values || count===null) return null;
  const chosen=diaryUnit[input];
  const serving_unit=chosen??values.unit;
  const serving_description=(chosen?count:values.amount)+' '+serving_unit;
  return {
    serving_description, serving_unit,
    consumedAmount:values.amount,
    ...(dimension(values.unit)==='ml'?{consumedMl:values.amount}:{}),
    ...(chosen?{selectedAmount:count,selectedUnit:chosen}:{}),
  };
}

/** Reopen a stored measured diary entry without inferring or substituting grams. */
export function readScannedServingDiary(input:unknown) {
  const row=record(input), portion=parseScannedPortion(row?.portion);
  if (!row || !portion) return null;
  const consumed=row.consumedAmount ?? row.consumedMl;
  if (!measuredAmount(consumed)) return null;
  const asText=(count:number)=>count.toFixed(12).replace(/\.?0+$/, '');
  const entry=(key:ScannedServingKey, count:number)=>({portion, rawPortion:row.portion, key, text:asText(count)});
  if (measuredAmount(row.selectedAmount) && typeof row.selectedUnit === 'string') {
    const key=scannedServingOptions(portion).find(x=>diaryUnit[x.key]===row.selectedUnit)?.key;
    if (key) {
      const scaled=scaleScannedPortion(portion,asText(row.selectedAmount),key);
      if (scaled && Math.abs(scaled.amount-consumed)<=1e-8*Math.max(consumed,1)) return entry(key,row.selectedAmount);
    }
  }
  // Previous releases stored the actual amount in the printed basis (e.g. mL).
  // Preserve that amount, including when new selected-unit metadata is invalid.
  return scaleScannedPortion(portion,asText(consumed),'measure') ? entry('measure',consumed) : null;
}

/** Same Food Details route as weighted foods, but never infer a mass. */
export function scanPortionDetailsData(input:unknown) {
  const portion=parseScannedPortion(input);
  if (!portion) return null;
  return {
    product_name: portion.name,
    brands: portion.brand,
    _macrogoal_measured_portion_v1: {
      name: portion.name, brand: portion.brand, label: portion.label,
      measure: portion.basis, calories: portion.calories, protein: portion.protein,
      carbs: portion.carbs, fat: portion.fat, fiber: portion.fiber, ...(portion.additionalNutrients ? {additionalNutrients:portion.additionalNutrients} : {}),
    },
  };
}
