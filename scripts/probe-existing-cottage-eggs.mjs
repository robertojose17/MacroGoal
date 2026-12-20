import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readApprovedDailyCatalog} from '../supabase/functions/generate-meal-plan/onboarding-preview/approved-daily-registry.mjs';
import {createReviewer} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-nutrient-refs.mjs';
import {createSaveEvidence} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-save-evidence.mjs';

const card=JSON.parse(readFileSync(new URL('../docs/reviewed-recipe-expansion/library-reconciliation/cottage-eggs-sr2018.json',import.meta.url),'utf8'));
const revision='existing-cottage-eggs-qa-1',panelRevision='sr-legacy-2018-04';
const ingredients=card.ingredients.map(a=>({kind:'usda',ref:a.ref,revision:panelRevision,grams:a.batchGrams/card.sourceBatchServings,panelGrams:100}));
const panels=card.ingredients.map(a=>({kind:'usda',ref:a.ref,revision:panelRevision,panel_g:100,values:a.values,extended:a.extended}));
const saveEvidence=lang=>({displayName:lang==='en'?'Creamy cottage cheese scrambled eggs':'Huevos revueltos con requesón',measuredServingG:null,
 releaseReview:'source reconciliation QA only',retail:card.ingredients.map((a,i)=>({ingredientIndex:i,ingredientRef:a.ref,ingredientKind:'usda',
 ingredientRevision:panelRevision,productKey:'catalog:'+a.ref,name:a[lang],brand:null,amount:ingredients[i].grams,unit:'g',amountEvidence:a.amountEvidence}))});
const imageUrl='https://esgptfiofoaeguslgvcq.supabase.co/storage/v1/object/public/recipe-images/recipes/'+card.recipeId+'.png';
const row={recipe_id:card.recipeId,review_revision:revision,available:true,reviewed_at:'2026-12-20T18:00:00Z',canonical_source_url:card.source,
 title_es:saveEvidence('es').displayName,title_en:saveEvidence('en').displayName,image_url:imageUrl,
 image_license_reference:'Macro Goal generated illustration: exact current recipe-image audit asset, 2026-11-09.',
 slots:['breakfast'],styles:['easy-recipes','under-30-minutes'],ingredients,evidence:{
  imageProof:{kind:'illustration'},
  daily_review_v1:{version:1,recipeRevision:revision,dietKeys:[],componentKeys:['egg','milk','butter','cottage-cheese','chives','black-pepper'],
    proteinKeys:['eggs','cottage-cheese'],componentCoverageVerified:true,panels,saveEvidence:saveEvidence('es'),closedInputCookingPortionBound:{
      kind:'closed-edible-inputs-equal-batch-split-v1',sourceUrl:card.source,fixedEdibleInputsOnly:true,
      allCookingLiquidsAndFatIncluded:true,noExternalAbsorptionOrUnlistedAdditions:true,equalSplitOfEntireCookedYield:true,
      sourceBatchServings:card.sourceBatchServings,totalEdibleInputG:card.ingredients.reduce((s,x)=>s+x.batchGrams,0),
      evidence:'All eggs, butter, cheese, herbs and pepper captured by edible input weight. No external water or coating. A half batch is one equal portion.'}}
 }};
const fake={from:()=>({select:()=>({eq:()=>({order:()=>({limit:async()=>({data:[structuredClone(row)]})})})})})};
const approved=await readApprovedDailyCatalog(fake,'es');
const r=approved.catalog[0];
assert.equal(r.recipeId,card.recipeId);
assert.equal(r.publishedServingReferenceG,card.referenceUpperBoundG);
assert.equal(r.imageIllustrative,true);
assert.equal(r.saveEvidence.measuredServingG,null);
assert.deepEqual(r.dietKeys,[]);
const macros=createReviewer(panels)({ingredients,servings:1});
const saved=createSaveEvidence(panels)(r,ingredients,1,macros);
assert.ok(Math.abs(macros.calories-221.745)<0.00001);
assert.ok(Math.abs(macros.protein-15.803775)<0.00001);
assert.ok(Math.abs(saved.extendedNutrition.sodium.value-276.27175)<0.00001);
assert.equal(saved.extendedNutrition['added-sugar'].value,null);
assert.equal(saved.grocery.items.length,5);
console.log(JSON.stringify({id:r.recipeId,stagedOnly:true,calories:macros.calories,protein:macros.protein,
 carbs:macros.carbs,fat:macros.fat,sodium:saved.extendedNutrition.sodium.value,servingG:saved.measuredServingG,internalBoundG:r.publishedServingReferenceG}));
