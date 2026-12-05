// Evidence is per the verified printed serving. Numeric values use the listed
// mass unit; the serving itself can be mL or another label measure.
const normalize = (s) => typeof s === 'string'
 ? s.normalize('NFKC').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[.:]/g,'').trim().replace(/\s+/g,' ')
 : '';
const factors = {g:1,mg:1e3,mcg:1e6};
const unit = s => {
 const key=normalize(s).replace(/^[μµu]g$/u,'mcg');
 return Object.hasOwn(factors,key) ? key : null;
};
const specs = [
 ['sugars','g','total sugars','sugars','azucares totales','azucares'],
 ['added-sugars','g','added sugars','includes added sugars','azucares anadidos','incluye azucares anadidos'],
 ['sugar-alcohols','g','sugar alcohol','sugar alcohols','polialcoholes'],
 ['starch','g','starch','almidon'],
 ['salt','g','salt','sal'],['sodium','mg','sodium','sodio'],
 ['saturated-fat','g','saturated fat','grasa saturada','grasas saturadas'],
 ['trans-fat','g','trans fat','grasa trans','grasas trans'],
 ['monounsaturated-fat','g','monounsaturated fat','grasa monoinsaturada','grasas monoinsaturadas'],
 ['polyunsaturated-fat','g','polyunsaturated fat','grasa poliinsaturada','grasas poliinsaturadas'],
 ['cholesterol','mg','cholesterol','colesterol'],
 ['soluble-fiber','g','soluble fiber','fibra soluble'],['insoluble-fiber','g','insoluble fiber','fibra insoluble'],
 ['omega-3-fat','g','omega-3','omega-3 fat'],['omega-6-fat','g','omega-6','omega-6 fat'],
 ['fructose','g','fructose','fructosa'],['glucose','g','glucose','glucosa'],['lactose','g','lactose','lactosa'],['sucrose','g','sucrose','sacarosa'],
 ['caffeine','mg','caffeine','cafeina'],['water','g','water','agua'],['alcohol','g','alcohol'],
 ['vitamin-a','mcg','vitamin a','vitamina a'],['vitamin-c','mg','vitamin c','vitamina c'],
 ['vitamin-d','mcg','vitamin d','vitamina d'],['vitamin-e','mg','vitamin e','vitamina e'],
 ['vitamin-k','mcg','vitamin k','vitamina k'],['vitamin-b1','mg','vitamin b1','vitamina b1','thiamin','thiamine','tiamina'],
 ['vitamin-b2','mg','vitamin b2','vitamina b2','riboflavin','riboflavina'],
 ['vitamin-pp','mg','vitamin b3','vitamina b3','niacin','niacina'],
 ['pantothenic-acid','mg','vitamin b5','vitamina b5','pantothenic acid','acido pantotenico'],
 ['vitamin-b6','mg','vitamin b6','vitamina b6'],['biotin','mcg','biotin','biotina','vitamin b7','vitamina b7'],
 ['folate','mcg','folate','folato','vitamin b9','vitamina b9'],['vitamin-b12','mcg','vitamin b12','vitamina b12'],
 ['choline','mg','choline','colina'],['calcium','mg','calcium','calcio'],['iron','mg','iron','hierro'],
 ['potassium','mg','potassium','potasio'],['magnesium','mg','magnesium','magnesio'],
 ['phosphorus','mg','phosphorus','fosforo'],['zinc','mg','zinc'],['copper','mg','copper','cobre'],
 ['manganese','mg','manganese','manganeso'],['selenium','mcg','selenium','selenio'],
 ['chromium','mcg','chromium','cromo'],['iodine','mcg','iodine','yodo'],['chloride','mg','chloride','cloruro'],
 ['molybdenum','mcg','molybdenum','molibdeno'],
];
const bounded = x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=1000000;
export function sanitizeMeasuredNutrients(input){
 if(!input||typeof input!=='object'||Array.isArray(input))return {};
 return Object.fromEntries(specs.flatMap(([key,u])=>{
  const row=Object.hasOwn(input,key)?input[key]:null;
  return row&&row.unit===u&&bounded(row.amount)?[[key,{amount:row.amount,unit:u}]]:[];
 }));
}
export function measuredNutrientsFromAgreement(evidence){
 if(!['two_read_agreement','partial'].includes(evidence?.status)||evidence.basis!=='per_serving')return {};
 const out={}, conflicts=new Set();
 for(const r of evidence.rows??[]){
  const spec=specs.find(([, , ...labels])=>labels.includes(normalize(r.row_label)));
  const from=unit(r.unit);
  if(!spec||!from||r.amount_qualifier!=='exact'||r.amount_status!=='transcribed'||!bounded(r.amount)||
     typeof r.printed_text!=='string'||/[<>≤≥~≈]/u.test(r.printed_text))continue;
  const cells=[...r.printed_text.matchAll(/(?:^|[^\d.,+\-])(\d+(?:[.,]\d+)?)\s*(mcg|mg|[μµu]g|g)\b/giu)];
  if(cells.length!==1||unit(cells[0][2])!==from||Number(cells[0][1].replace(',','.'))!==r.amount)continue;
  const [key,to]=spec;
  const amount=r.amount*factors[to]/factors[from];
  if(!bounded(amount))continue;
  if(out[key]&&out[key].amount!==amount)conflicts.add(key);else out[key]={amount,unit:to};
 }
 for(const key of conflicts)delete out[key];
 return out;
}
/** Keep the original macro gate as the authority; an optional disagreement is not a scan failure. */
export function carryMeasuredLabel(portion, first, second, reconcile){
 if(!portion)return portion;
 try {
  const left=first?.supplemental_label, right=second?.supplemental_label;
  const evidence=reconcile(left,right,{
   header:first?.selected_column_header, basis:'per_serving',serving_line:first?.serving_size_evidence,
  });
  const additionalNutrients=measuredNutrientsFromAgreement(evidence);
  return Object.keys(additionalNutrients).length?{...portion,additionalNutrients}:portion;
 } catch {return portion;}
}


/** Bind the supplemental read to the exact verified printed panel and core values. */
export function carryPublishedMeasuredLabel(portion, first, second, validatePanel, identity, reconcile){
 if(!portion||!first?.supplemental_label||!second?.supplemental_label)return portion;
 const corroboration=validatePanel(second,identity)?.portion;
 if(!corroboration||!['label','ml','calories','protein','carbs','fat'].every(k=>portion[k]===corroboration[k])||
    JSON.stringify(portion.measure)!==JSON.stringify(corroboration.measure))return portion;
 const servingLine=first.serving_heading+' '+first.serving;
 return carryMeasuredLabel(portion,
  {selected_column_header:first.header,serving_size_evidence:servingLine,supplemental_label:first.supplemental_label},
  {supplemental_label:second.supplemental_label},reconcile);
}

/** Two agreeing exact printed values from the selected weight column, as mass per 100 g. */
export function gramNutrientsFromAgreement(evidence, grams){
 if(!['per_100g','per_serving'].includes(evidence?.basis)||!Number.isFinite(grams)||grams<=0||grams>10000)return {};
 const per100=evidence.basis==='per_100g'?1:100/grams;
 const rows=measuredNutrientsFromAgreement({...evidence,basis:'per_serving'});
 return Object.fromEntries(Object.entries(rows).flatMap(([key,{amount,unit}])=>{
  const normalized=amount/factors[unit]*per100;
  return bounded(normalized)?[[key+'_100g',normalized]]:[];
 }));
}
