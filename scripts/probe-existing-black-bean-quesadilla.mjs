import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {contentPinnedPanel} from './library-nutrition-evidence.mjs';
import {readApprovedDailyCatalog} from '../supabase/functions/generate-meal-plan/onboarding-preview/approved-daily-registry.mjs';
import {createReviewer} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-nutrient-refs.mjs';
import {createSaveEvidence} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-save-evidence.mjs';
import {matchesRecipeExclusions} from '../supabase/functions/generate-meal-plan/onboarding-preview/owner-daily-policy.mjs';
const dir=new URL('../docs/reviewed-recipe-expansion/library-reconciliation/',import.meta.url);
const card=JSON.parse(readFileSync(new URL('black-bean-corn-quesadilla-v1.json',dir),'utf8'));
assert.equal(card.status,'draft-only');
const imageUrl='https://esgptfiofoaeguslgvcq.supabase.co/storage/v1/object/public/recipe-images/recipes/'+card.id+'.png';
const imagePath=process.env.MACRO_GOAL_QA_IMAGE;
if(imagePath)assert.equal(createHash('sha256').update(readFileSync(imagePath)).digest('hex'),card.illustration.sha256);
const revision='macrogoal-verywell-day1-blackbean-quesadilla-v1-20261220';
const panels=card.inputs.map(a=>contentPinnedPanel({kind:a.kind,ref:a.identity,revision:a.revision,panel_g:a.basisG,values:a.values,extended:a.extended}));
const ingredients=panels.map((a,i)=>({kind:a.kind,ref:a.ref,revision:a.revision,grams:card.inputs[i].g/card.servings,panelGrams:a.panel_g}));
const retail=card.inputs.map((a,i)=>({ingredientIndex:i,ingredientRef:a.identity,ingredientKind:a.kind,ingredientRevision:ingredients[i].revision,
 productKey:(a.kind==='label'?'gtin:':'catalog:')+a.identity,name:a.es,brand:a.brand,amount:ingredients[i].grams,unit:'g',amountEvidence:a.amountEvidence}));
const row={recipe_id:card.id,review_revision:revision,available:true,reviewed_at:'2026-12-20T19:18:00Z',canonical_source_url:card.source,
 title_es:'Quesadilla de frijoles negros y maíz con salsa y guacamole',title_en:'Black Bean and Corn Quesadilla with Salsa and Guacamole',
 image_url:imageUrl,image_license_reference:'Macro Goal existing first-party recipe illustration: '+card.illustration.sha256,slots:card.slots,styles:card.proposedStyles,
 steps_en:['Put the cooked, drained beans and cooked corn on half of a whole-wheat tortilla. Sprinkle the grated vegetarian cheddar over the filling and fold the tortilla.',
 'Heat both sides in a dry nonstick skillet until the cheese melts and the tortilla is crisp. Serve the measured portions of tomato salsa and guacamole on the side.'],
 steps_es:['Coloca los frijoles cocidos y escurridos y el maíz cocido en una mitad de la tortilla integral. Añade el cheddar rallado de cuajo microbiano y dobla la tortilla.',
 'Dora ambos lados en una sartén antiadherente sin aceite hasta que el queso se derrita. Sirve con las porciones medidas de salsa roja y guacamole.'],
 ingredients,evidence:{imageProof:card.illustration,daily_review_v1:{version:1,recipeRevision:revision,dietKeys:card.proposedDiets,componentKeys:card.components,proteinKeys:card.proteins,
 componentCoverageVerified:true,panels,saveEvidence:{measuredServingG:null,releaseReview:'Verified USDA recipe panels with the manufacturer label for a confirmed vegetarian cheddar.',retail},
 closedInputCookingPortionBound:{kind:'closed-edible-inputs-equal-batch-split-v1',sourceUrl:card.source,fixedEdibleInputsOnly:true,
 allCookingLiquidsAndFatIncluded:true,noExternalAbsorptionOrUnlistedAdditions:true,equalSplitOfEntireCookedYield:true,
 sourceBatchServings:card.servings,totalEdibleInputG:card.inputs.reduce((s,x)=>s+x.g,0),
 evidence:'The modeled portion uses one tortilla and one dry nonstick skillet, no oil or other additions, with the measured salsa and guacamole served cold. Starting weights form a conservative maximum; no final measured weight.'}}}};
const db={from:()=>({select:()=>({eq:()=>({order:()=>({limit:async()=>({data:[structuredClone(row)]})})})})})};
const {catalog}=await readApprovedDailyCatalog(db,'es');
const item=catalog[0];assert.equal(item.publishedServingReferenceG,334);
assert.equal(item.saveEvidence.measuredServingG,null);assert.equal(item.imageIllustrative,true);
assert.deepEqual(item.dietKeys,['vegetarian']);assert.deepEqual(item.styleKeys,[]);
assert.equal(matchesRecipeExclusions(item.componentKeys,['wheat']),true);
assert.equal(matchesRecipeExclusions(item.componentKeys,['milk']),true);
assert.equal(matchesRecipeExclusions(item.componentKeys,['black-beans']),true);
const calculated=createReviewer(panels)({ingredients,servings:1});
const proof=createSaveEvidence(panels)(item,ingredients,1,calculated);
for(const [k,v] of Object.entries(calculated))assert.ok(Math.abs(v-card.nutritionPerServing[k])<1e-6,k);
assert.ok(Math.abs(proof.extendedNutrition.sodium.value-card.nutritionPerServing.sodium)<1e-6);
assert.equal(proof.grocery.items.find(i=>i.productKey==='gtin:00078354707494').amount,28);
assert.equal(proof.extendedNutrition['added-sugar'].value,null);
if(process.argv.includes('--emit-staged-row'))console.log(JSON.stringify(row));
else if(process.argv.includes('--emit-save-proof'))console.log(JSON.stringify(proof));
else console.log(JSON.stringify({id:card.id,checkedImageBytes:Boolean(imagePath),draftOnly:true,calculatedNutrition:card.nutritionPerServing,servingG:null,internalBoundG:334}));
