import {measureBasis,parseLabelMeasure} from './labeledMeasure.mjs';
import {barcodeCandidates} from './volume-proof/identity.mjs';
import {openDraft,sealDraft,validBarcode,barcodeEvidence} from './volume-proof/contract.mjs';
const number=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const required=['calories','protein','carbs','fat'];
export const volumeKey=barcode=>validBarcode(barcode)?barcode.padStart(14,'0'):null;
const safeSource=s=>typeof s==='string'&&/^https:\/\/world\.openfoodfacts\.org\/product\/[0-9]{8,14}$/.test(s)?s:undefined;
export function validVolume(p) {
 if(!measureBasis(p)||!required.every(k=>number(p[k])&&p[k]<=100000)||(p.fiber!=null&&(!number(p.fiber)||p.fiber>100000)))return null;
 if(typeof p.name!=='string'||!p.name.trim()||typeof p.label!=='string'||!p.label.trim())return null;
 const source=safeSource(p.source);
 return {name:p.name.trim().slice(0,160),brand:typeof p.brand==='string'?p.brand.trim().slice(0,100):'',label:p.label.trim().slice(0,160),...(p.measure?{measure:measureBasis(p)}:{ml:p.ml}), calories:p.calories,protein:p.protein,carbs:p.carbs,fat:p.fat,fiber:p.fiber??null,...(source?{source}:{})};
}
export function parseVolumeLabel(raw) {
 if(raw?.match!==true||raw.readability!=='clear'||raw.ambiguous!==false||raw.selected_basis!=='per_serving'||!raw.nutrients||raw.serving_size_g!=null)return null;
 const line=raw.serving_size_evidence, label=raw.serving_quantity, header=raw.selected_column_header;
 // Multi-column labels require one uniquely identified column whose printed
 // amount and unit match the declaration. Generic "per serving" is allowed
 // only for an unambiguous single nutrition column.
 if(typeof line!=='string'||typeof label!=='string'||typeof header!=='string'||!Array.isArray(raw.detected_columns)||raw.detected_columns.length<1||raw.detected_columns.length>8||!raw.detected_columns.every(x=>typeof x==='string')||raw.detected_columns.filter(x=>x===header).length!==1||!/^(?:serving\s+size|tama[ñn]o\s+de\s+(?:la\s+)?porci[oó]n)\b/iu.test(line.trim()))return null;
 const parsed=parseLabelMeasure(label);
 if(!parsed||!line.toLowerCase().includes(label.trim().toLowerCase())||/\d\s*(?:g|kg)\b/i.test(line))return null;
 const exactHeader=(text)=>{
   const h=text.trim().match(/^(?:amount\s+)?(?:per|por)\s+(.+)$/i);
   const m=parseLabelMeasure(h?.[1]);return !!m&&m.amount===parsed.amount&&m.unit.toLowerCase()===parsed.unit.toLowerCase();
 };
 const generic=raw.detected_columns.length===1&&/^(?:amount\s+)?(?:per\s+serving|por\s+porci[oó]n)$/i.test(header.trim());
 if(!generic&&(!exactHeader(header)||raw.detected_columns.filter(exactHeader).length!==1))return null;
 const mlFrom=s=>Array.from(s.matchAll(/(?:^|[^\w.,+-])(\d+(?:[.,]\d+)?)\s*ml\b/gi),m=>Number(m[1].replace(',','.')));
 const volumes=mlFrom(label), lineVolumes=mlFrom(line);
 if(volumes.length!==lineVolumes.length||volumes.length>1||volumes.some((n,i)=>n!==lineVolumes[i]))return null;
 const amount=volumes.length?{ml:volumes[0]}:{measure:parsed};
 const names={calories:/^(?:calories|calor[ií]as|energy|energ[ií]a)$/i,protein:/^(?:protein|prote[ií]na)$/i,carbs:/^(?:total carbohydrates?|carbohidratos? totales?)$/i,fat:/^(?:total fat|grasa total)$/i,fiber:/^(?:dietary fib(?:er|re)|fibra diet[ée]tica)$/i};
 const n={};
 for(const k of [...required,'fiber']){
   const row=raw.nutrients[k]; if(k==='fiber'&&row?.value==null){n[k]=null;continue;}
   if(!row||!number(row.value)||row.unit!==(k==='calories'?'kcal':'g')||typeof row.row_label!=='string'||!names[k].test(row.row_label.trim())||row.column_header!==header||typeof row.printed_text!=='string'||/[<>≤≥~]/.test(row.printed_text))return null;
   const amounts=Array.from(row.printed_text.matchAll(/(?:^|[^\d.,+\-])(\d+(?:[.,]\d+)?)(?=\s*(?:g\b|kcal\b|$))/gi),m=>Number(m[1].replace(',','.')));
   if(amounts.length!==1||amounts[0]!==row.value||!row.printed_text.toLowerCase().includes(row.row_label.trim().toLowerCase()))return null;
   n[k]=row.value;
 }
 return validVolume({name:raw.product_name,brand:raw.brand,label,...amount,...n});
}
const equal=(a,b)=>!!a&&!!b&&JSON.stringify(measureBasis(a))===JSON.stringify(measureBasis(b))&&['calories','protein','carbs','fat','fiber'].every(k=>a[k]===b[k])&&a.label.toLowerCase()===b.label.toLowerCase()&&a.name.toLowerCase()===b.name.toLowerCase()&&a.brand.toLowerCase()===b.brand.toLowerCase();
export function twoMatchingVolumeReads(a,b) {
 const left=parseVolumeLabel(a),right=parseVolumeLabel(b);
 return equal(left,right)?left:null;
}
export async function volumeReview(portion, session, userId, secret, evidence) {
 const p=validVolume(portion),barcode=session.binding.barcode;
 if(!p)return null;
 const proofOk=['published_off_label','structured_off_volume'].includes(evidence?.kind)&&barcodeEvidence({barcode:evidence.barcode},barcode)==='matching'
  && safeSource(p.source)==='https://world.openfoodfacts.org/product/'+evidence.barcode;
 const proposal=proofOk?await sealDraft({version:1,kind:'volume',owner:userId,expires:session.expires,barcode,portion:p},secret):null;
 return {portion:p,proposal,barcode};
}
export async function publishVolume(body,deps) {
 const draft=await openDraft(body.proposal,deps.secret,deps.userId);
 const barcode=draft?.barcode, p=validVolume(draft?.portion);
 if(draft?.kind!=='volume'||!p||!volumeKey(barcode)||!p.source||typeof body.meal_item_id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.meal_item_id))throw Error('invalid_proposal');
 const {data,error}=await deps.supabase.from('meal_items').select('off_data,grams,meals!inner(user_id)').eq('id',body.meal_item_id).eq('meals.user_id',deps.userId).maybeSingle();
 const snap=data?.off_data?._macrogoal_scan_volume_v1;
 const amount=p.measure?snap?.consumedAmount:snap?.consumedMl;
 if(error||!data||data.grams!==null||!number(amount)||amount===0||amount>10000||!equal(p,validVolume(snap.portion)))throw Error('save_conflict');
 const matched=await deps.supabase.from('food_items').select('id').in('barcode',barcodeCandidates(barcode)).is('barcode_duplicate_of',null).limit(1);
 if(matched.error)throw Error('save_conflict');
 if(matched.data?.length)return {status:'existing'};
 const stored=await deps.supabase.from('scanned_volume_catalog_v1').upsert({gtin:volumeKey(barcode),portion:p},{onConflict:'gtin',ignoreDuplicates:true});
 if(stored.error)throw Error('save_conflict');
 return {status:'approved'};
}

export function offStructuredVolume(p) {
 if(typeof p?.serving_size!=='string'||!volumeKey(p.code))return null;
 const parsed=parseLabelMeasure(p.serving_size);
 if(!parsed||/\d\s*(?:g|kg)\b/i.test(p.serving_size))return null;
 let basis;
 if(p.serving_quantity_unit==='ml'){
   const ml=typeof p.serving_quantity==='number'?p.serving_quantity:typeof p.serving_quantity==='string'&&/^\d+(?:\.\d+)?$/.test(p.serving_quantity)?Number(p.serving_quantity):NaN;
   const found=Array.from(p.serving_size.matchAll(/(?:^|[^\w.,+-])(\d+(?:\.\d+)?)\s*ml\b/gi),m=>Number(m[1]));
   if(!found.length||found.some(n=>n!==ml))return null;
   basis={ml};
 }else{
   // Do not repurpose OFF's normalized per-100 fields or a separate mass portion.
   if(p.nutrition_data_per!=='serving'||['g','kg','mg'].includes(p.serving_quantity_unit)||parsed.unit==='mL')return null;
   if(p.serving_quantity_unit&&parseLabelMeasure('1 '+p.serving_quantity_unit)?.unit!==parsed.unit)return null;
   if(p.serving_quantity!=null&&Number(p.serving_quantity)!==parsed.amount)return null;
   basis={measure:parsed};
 }
 const n=p.nutriments||{};
 const get=k=>number(n[k+'_serving'])&&[undefined,null,'','='].includes(n[k+'_modifier'])?n[k+'_serving']:null;
 return validVolume({name:p.product_name,brand:p.brands,label:p.serving_size,...basis,calories:get('energy-kcal'),protein:get('proteins'),carbs:get('carbohydrates'),fat:get('fat'),fiber:get('fiber'),source:'https://world.openfoodfacts.org/product/'+p.code});
}
