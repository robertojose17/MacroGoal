import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {contentPinnedPanel} from './library-nutrition-evidence.mjs';
import {readApprovedDailyCatalog} from '../supabase/functions/generate-meal-plan/onboarding-preview/approved-daily-registry.mjs';
import {createReviewer} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-nutrient-refs.mjs';
import {createSaveEvidence} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-save-evidence.mjs';
import {createDailyReviewedMaterializer} from '../supabase/functions/generate-meal-plan/onboarding-preview/daily-reviewed-materializer.mjs';

const dir=new URL('../docs/reviewed-recipe-expansion/library-reconciliation/',import.meta.url);
const card=JSON.parse(readFileSync(new URL('rainbow-vegetable-bowl-v1.json',dir),'utf8'));
assert.equal(card.status,'draft-only');
const art=readFileSync(new URL('rainbow-vegetable-bowl.webp',dir));
assert.equal(createHash('sha256').update(art).digest('hex'),card.illustration.sha256);
const revision='existing-rainbow-bowl-qa-only-v1';
const panels=card.inputs.map(a=>contentPinnedPanel({kind:a.kind,ref:a.identity,revision:a.revision,panel_g:a.basisG,values:a.values,extended:a.extended}));
const ingredients=panels.map((a,i)=>({kind:a.kind,ref:a.ref,revision:a.revision,grams:card.inputs[i].g/card.servings,panelGrams:a.panel_g}));
const retail=card.inputs.map((a,i)=>({ingredientIndex:i,ingredientRef:a.identity,ingredientKind:a.kind,ingredientRevision:ingredients[i].revision,
 productKey:(a.kind==='label'?'gtin:':'catalog:')+a.identity,name:a.es,brand:a.brand,amount:ingredients[i].grams,unit:'g',amountEvidence:a.amountEvidence}));
const row={recipe_id:card.id,review_revision:revision,available:true,reviewed_at:'2026-12-20T19:00:00Z',canonical_source_url:card.source,
 title_es:'Bowl de verduras asadas con tahini y cáñamo',title_en:'Roasted Rainbow Vegetable Bowl',image_url:'https://fixture.invalid/source/rainbow-bowl.webp',
 image_license_reference:'Macro Goal original illustration reviewed in QA: '+card.illustration.sha256,slots:['breakfast','lunch','dinner'],
 styles:card.proposedStyles,ingredients,evidence:{imageProof:{kind:'illustration'},daily_review_v1:{version:1,recipeRevision:revision,
 dietKeys:card.proposedDiets,componentKeys:card.components,proteinKeys:[],componentCoverageVerified:true,panels,
 saveEvidence:{measuredServingG:null,releaseReview:'Publisher metric edition, exact label verification QA; no live write.',retail},
 closedInputCookingPortionBound:{kind:'closed-edible-inputs-equal-batch-split-v1',sourceUrl:card.source,fixedEdibleInputsOnly:true,
 allCookingLiquidsAndFatIncluded:true,noExternalAbsorptionOrUnlistedAdditions:true,equalSplitOfEntireCookedYield:true,
 sourceBatchServings:card.servings,totalEdibleInputG:card.inputs.reduce((t,i)=>t+i.g,0),
 evidence:'Two sheet pans, all spray/oil and measured dressing included; divide each roasted component and topping evenly between plates.'}}}};
const db={from:()=>({select:()=>({eq:()=>({order:()=>({limit:async()=>({data:[structuredClone(row)]})})})})})};
const {catalog,panelRegistry}=await readApprovedDailyCatalog(db,'es');
const current=catalog[0];
assert.equal(current.publishedServingReferenceG,514);
assert.equal(current.saveEvidence.measuredServingG,null);
assert.equal(current.imageIllustrative,true);
assert.deepEqual(current.dietKeys,['vegetarian','vegan']);
assert.deepEqual(current.styleKeys,['easy-recipes']);
const n=createReviewer(panels)({ingredients,servings:1});
const proof=createSaveEvidence(panels)(current,ingredients,1,n);
for(const [k,v] of Object.entries(n))assert.ok(Math.abs(v-card.nutrientsPerServing[k])<1e-6,k);
assert.ok(Math.abs(proof.extendedNutrition.sodium.value-card.nutrientsPerServing.sodium)<1e-6);
assert.equal(proof.grocery.items.find(i=>i.productKey==='gtin:00716519090035').amount,45);
assert.equal(proof.extendedNutrition['added-sugar'].value,null);
const members=['breakfast','lunch','dinner','snack'].map((slot,i)=>({...current,slots:[slot],publishedServingReferenceG:i===3?450:514,recipeId:'c035de80-1bde-442f-8975-00000000000'+i}));
const goals={calories:1800,protein:95,carbs:210,fat:65};
const compose=createDailyReviewedMaterializer({reviewedPanelRegistry:panelRegistry,eligibleEditorialCatalog:members,preferenceRevision:'offline',requireGoalFit:false});
const choices=members.map((r,i)=>({recipeId:r.recipeId,recipeRevision:r.recipeRevision,multiplier:i===3?.5:.75}));
assert.equal(compose({choices,currentPreferenceRevision:'offline',goal:goals}).meals[0].measuredServingG,null);
choices[0].multiplier=1;
assert.throws(()=>compose({choices,currentPreferenceRevision:'offline',goal:goals}),/portion_reference_over_limit/);
if(process.argv.includes('--emit-staged-row'))console.log(JSON.stringify(row));
else console.log(JSON.stringify({id:card.id,readyToPublish:false,exactNutrition:card.nutrientsPerServing,servingG:null,internalBoundG:514,plannerNonSnackMax:.75}));
