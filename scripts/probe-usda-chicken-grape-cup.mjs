import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createReviewer } from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-nutrient-refs.mjs';
import { createSaveEvidence } from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-save-evidence.mjs';
import { readApprovedDailyCatalog } from '../supabase/functions/generate-meal-plan/onboarding-preview/approved-daily-registry.mjs';
import { createDailyReviewedMaterializer } from '../supabase/functions/generate-meal-plan/onboarding-preview/daily-reviewed-materializer.mjs';
import { publicFull } from '../supabase/functions/generate-meal-plan/onboarding-preview/public-reviewed-plan.mjs';

// This is a network-free acceptance prototype for a real published dish, not a migration.
const card = JSON.parse(readFileSync(new URL('../docs/reviewed-recipe-expansion/usda-chicken-colby-grape-cup-v1.json',import.meta.url),'utf8'));
assert.equal(card.readyToPublish,false);
const sr = JSON.parse(readFileSync(process.argv[2] ?? new URL('../docs/reviewed-recipe-expansion/evidence/usda-chicken-colby-grape-cup-sr2018.json', import.meta.url), 'utf8'));
const revision = 'sr-legacy-2018-04';
const gpt = 28.349523125 / 25;
const grocery = [
  { key:'cooked-rotisserie-chicken-breast',en:'Cooked rotisserie chicken breast',es:'Pechuga de pollo rostizada cocida',quantity:18*gpt,note:'Recipe ingredient is ready-to-use prepared breast, diced; whole bird purchase yield is not implied.' },
  { key:'colby-cheese',en:'Colby cheese',es:'Queso Colby',quantity:12.5*gpt,note:'Prepared cheese, edible weight as published.' },
  { key:'red-seedless-grapes',en:'Seedless red grapes',es:'Uvas rojas sin semillas',quantity:137.75*gpt,note:'USDA Marketing Guide: 8 lb 9¾ oz as purchased; edible halved grapes are about 8 lb 5½ oz, not the grocery amount.' }
];
const ingredient = card.ingredients.map(k=>({kind:'usda',ref:k.ref,revision,panelGrams:100,grams:k.grams}));
const panels = card.ingredients.map(k=>{
 const [calories,protein,carbs,fat,fiber,sodium] = k.nutrition;
 const extended = sr[k.ref];
 assert.equal(extended.sodium.value,sodium);
 return {kind:'usda',ref:k.ref,revision,panel_g:100,values:{calories,protein,carbs,fat,fiber},extended};
});
const ctor=lang=>({
 displayName:card.title[lang],
 measuredServingG:null,
 releaseReview:'offline evidence-only assembly candidate',
 retail:ingredient.map((k,i)=>({
  ingredientIndex:i,ingredientRef:k.ref,ingredientKind:k.kind,ingredientRevision:k.revision,productKey:'catalog:'+grocery[i].key,
  name:grocery[i][lang],brand:null,amount:grocery[i].quantity,unit:'g',amountEvidence:grocery[i].note,
 })),
});
const review=createReviewer(panels), attest=createSaveEvidence(panels);
const result=review({ingredients:ingredient,servings:1});
assert.deepEqual(Object.keys(result),['calories','protein','carbs','fat','fiber']);
Object.values(result).forEach((x,i)=>assert.ok(Math.abs(x-card.computedPerServing[i])<1e-9));
const proof=attest({saveEvidence:ctor('es')},ingredient,1,result);
assert.equal(proof.measuredServingG,null);
assert.equal(proof.grocery.items[2].amount,137.75*gpt);
assert.ok(proof.grocery.items[2].amount>ingredient[2].grams);
assert.ok(Math.abs(proof.extendedNutrition.sodium.value-card.computedPerServing[5])<1e-9);
assert.equal(proof.extendedNutrition['added-sugar'].value,null);
const row={recipe_id:'e3214113-d157-4255-b72a-0af254c5dda0',review_revision:'fixture-only-20261220',available:true,reviewed_at:'2026-12-20T17:50:00.000Z',
 canonical_source_url:card.source.url,image_url:card.image.url,image_license_reference:card.image.rightsPage,title_en:card.title.en,title_es:card.title.es,
 slots:['snack'],styles:card.proposedStyles,ingredients:ingredient,
 evidence:{daily_review_v1:{version:1,recipeRevision:'fixture-only-20261220',dietKeys:[],componentKeys:card.components,proteinKeys:['chicken'],componentCoverageVerified:true,publishedServingReferenceG:card.yield.finishedAvgGPublishedOriginal,panels,saveEvidence:ctor('es')}}};
const fixture=value=>({from:(name)=>{
 assert.equal(name,'onboarding_recipe_catalog_v1');
 return {select:()=>({eq:(key,filter)=>{
  assert.equal(key,'available');assert.equal(filter,true);
  return {order:()=>({limit:async()=>({data:[structuredClone(value)]})})};
 }})};
}});
const fake=fixture(row);
for(const lang of ['en','es']){
 const {catalog}=await readApprovedDailyCatalog(fake,lang);
 assert.equal(catalog.length,1);
 assert.equal(catalog[0].saveEvidence.displayName,card.title[lang]);
 assert.deepEqual(catalog[0].dietKeys,[]);
 assert.equal(catalog[0].saveEvidence.measuredServingG,null);
}
const asAssembly=structuredClone(row);
const evidence=asAssembly.evidence.daily_review_v1;
delete evidence.publishedServingReferenceG;
evidence.assemblyPortionBound={
 kind:'fixed-edible-assembly-v1', sourceUrl:card.source.url, fixedEdibleInputsOnly:true,
 hasMassChangingPreparation:false, evidence:'Published dish assembled from fixed ready-to-eat edible weights; no heat or dilution after weighing.',
};
const assembled=await readApprovedDailyCatalog(fixture(asAssembly),'es');
const assembledRecipe=assembled.catalog[0];
assert.equal(assembledRecipe.publishedServingReferenceG,186);
assert.equal(assembledRecipe.saveEvidence.measuredServingG,null);
const fixedGoal={calories:1600,protein:100,carbs:180,fat:54};
const slots=['breakfast','lunch','dinner','snack'];
const forTest=slots.map((slot,i)=>({...assembledRecipe,recipeId:`f3e2b543-0fbe-4c5e-975f-00000000000${i}`,slots:[slot]}));
const materialize=createDailyReviewedMaterializer({reviewedPanelRegistry:assembled.panelRegistry,eligibleEditorialCatalog:forTest,preferenceRevision:'offline',requireGoalFit:false});
const choices=forTest.map(r=>({recipeId:r.recipeId,recipeRevision:r.recipeRevision,multiplier:1.75}));
let assembledPlan=materialize({choices,currentPreferenceRevision:'offline',goal:fixedGoal});
assert.equal(assembledPlan.meals[3].publishedServingReferenceG,325.5);
const pub=publicFull({previewId:'offline',readyToSave:true,plan:assembledPlan}).plan.meals[3];
assert.equal(pub.measuredServingG,null);
assert.equal('publishedServingReferenceG' in pub,false);
choices[3].multiplier=2;
assert.throws(()=>materialize({choices,currentPreferenceRevision:'offline',goal:fixedGoal}),/portion_reference_over_limit/);
for(const modify of [
 e=>{e.assemblyPortionBound.hasMassChangingPreparation=true},
 e=>{e.assemblyPortionBound.sourceUrl='https://example.org/unrelated'},
 e=>{e.saveEvidence.measuredServingG=165},
 e=>{e.publishedServingReferenceG=145},
 e=>{e.assemblyPortionBound.evidence=''},
]){
 const bad=structuredClone(asAssembly);
 modify(bad.evidence.daily_review_v1);
 await assert.rejects(readApprovedDailyCatalog(fixture(bad),'es'),/verified_plan_unavailable/);
}
console.log(JSON.stringify({id:card.id,stagedOnly:true,portionReferenceG:row.evidence.daily_review_v1.publishedServingReferenceG,computed:result,grocery:proof.grocery,extendedNutrition:proof.extendedNutrition},null,2));
