import * as Crypto from 'expo-crypto';
import { buildSyntheticOffData } from '@/utils/servingParser';
import { DAILY_NUTRIENTS } from '@/utils/dailyNutrition';
import type { OpenFoodFactsProduct } from '@/utils/openFoodFacts';

const normal = (value: unknown) => typeof value === 'string' && /^(?:\d{8}|\d{12,14})$/.test(value) ? value.padStart(14,'0') : null;
const amount = (value: unknown): value is number => typeof value==='number' && Number.isFinite(value) && value>=0;
const macros = ['calories','protein','carbs','fat'] as const;
export function canUseScanDiary(route:Record<string,unknown>) {
  return !route.itemId&&!route.planId&&(!route.mode||route.mode==='view'||route.mode==='diary')
    && !['my_meals_builder','my-meals'].includes(String(route.context));
}
type Candidate={name:string;brand:string;barcode?:unknown;serving_g:number;serving:string;nutrition:Record<string,number|null>;additional_nutriments_100g?:unknown;image_url?:string;exact_barcode?:boolean;can_confirm:boolean;proposal?:string;conflicts?:string[];label_issue?:string;provenance:{kind:string}};
export function completeScanCandidate(c:Candidate) {
  return !!c.name?.trim()&&!!c.serving?.trim()&&amount(c.serving_g)&&c.serving_g>0
    && !c.conflicts?.length&&!c.label_issue&&macros.every(k=>amount(c.nutrition?.[k]));
}
export function exactScanProposal(c:Candidate, scan:string) {
  const code=normal(scan);
  return completeScanCandidate(c)&&!!code&&code===normal(c.barcode)&&c.exact_barcode===true&&c.can_confirm===true
    && ['source_record','source_label'].includes(c.provenance?.kind)&&typeof c.proposal==='string'&&c.proposal
    ? c.proposal : undefined;
}
const gramExtras=new Set(DAILY_NUTRIENTS.map(n=>n.key+'_100g'));
export function attachVerifiedGramLabel(product:OpenFoodFactsProduct,c:Candidate):OpenFoodFactsProduct{
  const raw=c.additional_nutriments_100g;
  if(c.provenance?.kind!=='physical_label'||!raw||typeof raw!=='object'||Array.isArray(raw)||!completeScanCandidate(c))return product;
  const name=(v:string|undefined)=>v?.trim().normalize('NFKC').toLowerCase()??'';
  if(name(c.name)!==name(product.product_name)||name(c.brand)!==name(product.brands))return product;
  const expected=[['energy-kcal_100g','calories'],['proteins_100g','protein'],['carbohydrates_100g','carbs'],['fat_100g','fat']] as const;
  if(!expected.every(([key,core])=>{
    const normalized=product.nutriments?.[key], declared=c.nutrition[core];
    return amount(normalized)&&amount(declared)&&Math.abs(normalized*c.serving_g/100-declared)<1e-7;
  }))return product;
  const verified=Object.fromEntries(Object.entries(raw).filter(([key,value])=>gramExtras.has(key)&&amount(value)&&value<=1000000));
  if(!Object.keys(verified).length)return product;
  return {...product,_source:'supabase',_macrogoal_catalog_mass_v1:'100g',nutriments:{...product.nutriments,...verified}};
}
export function scanCandidateOffData(c:Candidate) {
  if(!completeScanCandidate(c))return null;
  const {calories,protein,carbs,fat,fiber}=c.nutrition;
  const product=buildSyntheticOffData({
    name:c.name,brand:c.brand,serving_size:c.serving_g,serving_unit:'g',
    serving_description:c.serving,image_url:c.image_url,macros_per:'serving',calories,protein,carbs,fat,fiber,
  },{preserveServing:true});
  return JSON.stringify(attachVerifiedGramLabel(product,c));
}
const previews=new Map<string,{owner:string;offData:string;expires:number}>();
export function makeScanDiaryOnlyPreview(owner:string,offData:string,expires?:number) {
  const now=Date.now();
  for(const [key,row] of previews)if(row.expires<=now||row.owner!==owner)previews.delete(key);
  const id=Crypto.randomUUID();
  const end=typeof expires==='number'&&Number.isFinite(expires)?Math.min(expires,now+1200000):now+1200000;
  previews.set(id,{owner,offData,expires:end});
  return id;
}
export function readScanDiaryOnlyPreview(key:unknown,owner:string,offData:string|undefined,now=Date.now()) {
  const row=typeof key==='string'?previews.get(key):undefined;
  return !!row&&row.owner===owner&&row.offData===offData&&row.expires>now;
}
