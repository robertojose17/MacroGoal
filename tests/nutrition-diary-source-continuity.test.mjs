import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {usdaSearchNutriments} from '../supabase/functions/_shared/nutritionProvider.mjs';
import {carryMeasuredLabel,carryPublishedMeasuredLabel,gramNutrientsFromAgreement,sanitizeMeasuredNutrients} from '../supabase/functions/_shared/measuredNutrients.mjs';
import {reconcileSupplementalReads} from '../supabase/functions/vision-nutrition-extract/label-all-rows.mjs';
import {readScannedServingDiary,scaleScannedPortion,scannedServingDiaryFields,scanPortionDetailsData} from '../utils/scannedMeasuredPortion.ts';
import {DAILY_NUTRIENTS,measuredValue,normalizedValue,sumDailyNutrition} from '../utils/dailyNutrition.ts';

const count=(_id,nutrientId,unitName,value)=>({nutrientId,unitName,value});
const raw={fdcId:1234,description:'Test apple raw',dataType:'Foundation',foodNutrients:[
 count('a',1008,'KCAL',52),count('b',1003,'G',1),count('c',1004,'G',1),count('d',1005,'G',12),
 count('c',1162,'MG',20),count('s',1093,'MG',0),count('k',1092,'MG',120),count('b12',1178,'UG',0.4),
 count('fat',1258,'G',0.6),count('sugar',2000,'G',5),count('added',1235,'G',0),
 count('wrong',1106,'IU',10),count('conflict1',1087,'MG',120),count('conflict2',1087,'MG',150),
]};
const nutrient=k=>DAILY_NUTRIENTS.find(n=>n.key===k);
const known=(rows,key)=>rows.rows.find(x=>x.key===key);
const meal=(...meal_items)=>({meal_items});
const roundTrip=x=>JSON.parse(JSON.stringify(x));
test('USDA nutrient projection persists known zeros, correct units and a missing catalog link',()=>{
 const off_data=roundTrip({_source:'usda',nutriments:usdaSearchNutriments(raw)});
 assert.equal(off_data.nutriments['energy-kcal_100g'],52);
 assert.equal(off_data.nutriments['vitamin-a_100g'],undefined);
 assert.equal(off_data.nutriments['calcium_100g'],undefined);
 for(const [grams,expected] of [[50,10],[125,25]]){
  const entry={id:'1',grams,logged_nutriments:off_data.nutriments,logged_source:off_data._source,logged_usda_basis:'100g',food_items:null};
  const totals=sumDailyNutrition([meal(entry)]);
  assert.equal(known(totals,'vitamin-c').amount,expected);
  assert.equal(known(totals,'sodium').amount,0);
  assert.equal(known(totals,'added-sugars').amount,0);
  assert.ok(Math.abs(known(totals,'vitamin-b12').amount-grams*.004)<1e-12);
  assert.equal(normalizedValue(off_data.nutriments,nutrient('vitamin-c'),grams),expected);
 }
});

const heading='Amount per serving', servingLine='Serving size 1 cup (240 mL)';
const labelRow=(row_label,amount_text,unit,printed_text,dv_text=null,column_header=heading)=>({row_label,amount_text,unit,printed_text,dv_text,column_header});
const label=(rows,column=heading)=>({schema:'label_rows_v1',declared_serving_line:servingLine,selected_column_header:column,selected_basis:'per_serving',complete:true,rows});
const reads=rows=>({selected_column_header:heading,serving_size_evidence:servingLine,supplemental_label:label(rows)});
const core={name:'Synthetic almond drink',brand:'Fixture',label:'1 cup (240 mL)',ml:240,calories:50,protein:1,carbs:2,fat:3,fiber:null};
const sodium=labelRow('Sodium','180','mg','Sodium 180 mg (8%)','8%');
const calcium=labelRow('Calcium','300','mg','Calcium 300 mg');
const vitaminD=labelRow('Vitamin D','4','µg','Vitamin D 4 µg');
const zeros=labelRow('Total Sugars','0','g','Total Sugars 0 g');
const rows=[sodium,calcium,vitaminD,zeros];

test('physical mL label: two reads → selected product → meal JSON → edit and reopen → daily sum',()=>{
 const panel=carryMeasuredLabel(core,reads(rows),reads([...rows].reverse()),reconcileSupplementalReads);
 const rawPortion=scanPortionDetailsData(roundTrip(panel))._macrogoal_measured_portion_v1;
 const linked={id:'catalog',grams:50,food_items:{macros_per:'100g',sodium_mg:40}};
 for(const [text,expected] of [['60',45],['180',135]]){
  const parsed=readScannedServingDiary({portion:rawPortion,consumedMl:240}).portion;
  const {serving_description,serving_unit,...consumption}=scannedServingDiaryFields(parsed,text,'measure');
  const persisted=roundTrip({portion:rawPortion,...consumption});
  const reopened=readScannedServingDiary(persisted);
  assert.equal(reopened.text,text);
  const selected=scaleScannedPortion(reopened.portion,reopened.text,reopened.key);
  assert.equal(selected.grams,null);
  assert.equal(measuredValue(reopened.portion.additionalNutrients,nutrient('sodium'),selected.quantity),expected);
  const totals=sumDailyNutrition([meal(linked,{id:'scan',grams:null,measured:persisted})]);
  assert.equal(known(totals,'sodium').amount,expected+20);
  assert.equal(known(totals,'vitamin-d').amount,text==='60'?1:3);
  assert.equal(known(totals,'vitamin-d').known,1);
  assert.equal(known(totals,'sugars').amount,0);
  assert.equal(known(totals,'salt'),undefined);
  assert.equal(serving_unit,'mL');
  assert.equal(serving_description,text+' mL');
 }
});
test('different readings, %DV-only, less-than and wrong columns never turn into exact nutrition',()=>{
 const limited=labelRow('Total Sugars','<1','g','Total Sugars <1 g');
 const dvOnly=labelRow('Vitamin C',null,null,'Vitamin C 5%','5%');
 const disagree=labelRow('Calcium','250','mg','Calcium 250 mg');
 const unqualified=labelRow('Total Sugars','1','g','Total Sugars <1 g');
 const result=carryMeasuredLabel(core,reads([sodium,calcium,limited,dvOnly]),reads([sodium,disagree,limited,dvOnly]),reconcileSupplementalReads);
 assert.deepEqual(result.additionalNutrients,{sodium:{amount:180,unit:'mg'}});
 assert.deepEqual(carryMeasuredLabel(core,reads([unqualified]),reads([unqualified]),reconcileSupplementalReads),core);
 assert.deepEqual(carryMeasuredLabel(core,reads(rows),{supplemental_label:label(rows,'Per container')},reconcileSupplementalReads), core);
 assert.deepEqual(carryMeasuredLabel(core,reads(rows),null,reconcileSupplementalReads),core);
 assert.deepEqual(sanitizeMeasuredNutrients({sodium:{amount:1,unit:'IU'},'vitamin-d':{amount:0,unit:'mcg'},bogus:{amount:1,unit:'mg'}}),{'vitamin-d':{amount:0,unit:'mcg'}});
});
test('published panel must preserve the same exact serving and corroborate nutrients',()=>{
 const first={header:heading,serving_heading:'Serving size',serving:'1 cup (240 mL)',supplemental_label:label(rows)};
 const same={...first,portion:core};
 const validate=(p)=>({portion:p.portion});
 const call=p=>carryPublishedMeasuredLabel(core,first,p,validate,{},reconcileSupplementalReads);
 assert.equal(call(same).additionalNutrients.calcium.amount,300);
 assert.deepEqual(call({...same,portion:{...core,ml:100}}),core);
 assert.deepEqual(call({...same,portion:{...core,calories:30}}),core);
});
test('candidate connects the mobile routes and keeps the owner and calendar-day restrictions',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 assert.match(read('components/BarcodeRecoveryScreen.tsx'),/measured_nutrients_v1:'v1'/);
 assert.match(read('components/FoodDetailsLayout.tsx'),/measuredValue\(measured.additionalNutrients/);
 assert.match(read('components/FoodDetailsLayout.tsx'),/mode==='edit'\?savedOffDataRef.current:product/);
 assert.match(read('components/FoodDetailsLayout.tsx'),/portion:measuredEdit.entry.rawPortion/);
 assert.match(read('components/DailyNutritionDisclosure.tsx'),/\.eq\('user_id',owner\)\.eq\('date',date\)/);
 assert.match(read('supabase/function-overlays/vision-103-measured-nutrients.patch'),/reconcileSupplementalReads/);
});

test('two-read gram label projects exact nutrients once and rejects missing or qualified rows',()=>{
 const v=[sodium,calcium,vitaminD,zeros];
 const evidence=reconcileSupplementalReads(label(v),label(v),{header:heading,serving_line:servingLine,basis:'per_serving'});
 const perServing=gramNutrientsFromAgreement(evidence,50);
 assert.equal(perServing['sodium_100g'],.36);
 assert.equal(perServing['sugars_100g'],0);
 assert.equal(perServing['vitamin-d_100g'],.000008);
 assert.equal(gramNutrientsFromAgreement({...evidence,basis:'per_100g'},50)['sodium_100g'],.18);
 assert.deepEqual(gramNutrientsFromAgreement(evidence,0),{});
 assert.deepEqual(gramNutrientsFromAgreement({...evidence,status:'unavailable'},50),{});
 assert.deepEqual(gramNutrientsFromAgreement({...evidence,basis:'per_100mL'},50),{});
});
