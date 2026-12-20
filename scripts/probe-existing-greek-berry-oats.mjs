import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {contentPinnedPanel} from './library-nutrition-evidence.mjs';
import {readApprovedDailyCatalog} from '../supabase/functions/generate-meal-plan/onboarding-preview/approved-daily-registry.mjs';
import {createReviewer} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-nutrient-refs.mjs';
import {createSaveEvidence} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-save-evidence.mjs';
import {matchesRecipeExclusions} from '../supabase/functions/generate-meal-plan/onboarding-preview/owner-daily-policy.mjs';
import {createDailyReviewedMaterializer} from '../supabase/functions/generate-meal-plan/onboarding-preview/daily-reviewed-materializer.mjs';

const dir=new URL('../docs/reviewed-recipe-expansion/library-reconciliation/',import.meta.url);
const card=JSON.parse(readFileSync(new URL('berry-overnight-oats-greek-v1.json',dir),'utf8'));
assert.equal(card.status,'draft-only');
const asset=readFileSync(new URL('berry-overnight-oats-greek.webp',dir));
assert.equal(createHash('sha256').update(asset).digest('hex'),card.illustration.sha256);
const revision='macrogoal-nc-extension-berry-oats-greek-v1-20261220';
const panels=card.inputs.map(a=>contentPinnedPanel({kind:a.kind,ref:a.identity,revision:a.revision,panel_g:a.basisG,values:a.values,extended:a.extended}));
const ingredients=panels.map((a,i)=>({kind:a.kind,ref:a.ref,revision:a.revision,grams:card.inputs[i].g/card.servings,panelGrams:a.panel_g}));
const retail=card.inputs.map((a,i)=>({ingredientIndex:i,ingredientRef:a.identity,ingredientKind:a.kind,ingredientRevision:ingredients[i].revision,
 productKey:'catalog:'+a.identity,name:a.es,brand:a.brand,amount:ingredients[i].grams,unit:'g',amountEvidence:a.amountEvidence}));
const row={recipe_id:card.id,review_revision:revision,available:true,reviewed_at:'2026-12-20T19:13:00Z',canonical_source_url:card.source,
 title_es:'Avena fría con yogur griego y frutos rojos',title_en:'Overnight Oats with Greek Yogurt and Berries',image_url:'https://fixture.invalid/source/berry-overnight-oats-greek.webp',
 image_license_reference:'Macro Goal original corrected illustration: '+card.illustration.sha256,slots:['breakfast'],styles:card.proposedStyles,
 steps_en:['Mix the dry rolled oats with the almond beverage, yogurt, chia, maple syrup, and vanilla in a jar with a lid.',
 'Stir in the blueberries and sliced strawberries or reserve them for serving. Cover and refrigerate for at least two hours, ideally overnight.'],
 steps_es:['Mezcla las hojuelas de avena con la bebida de almendras, el yogur, la chía, el jarabe de arce y la vainilla en un frasco con tapa.',
 'Incorpora los arándanos y las fresas, o resérvalos para servir. Tapa y refrigera al menos dos horas, idealmente hasta el día siguiente.'],
 ingredients,evidence:{imageProof:{kind:'illustration',author:'Macro Goal',sha256:card.illustration.sha256,evidence:card.illustration.notes},
 daily_review_v1:{version:1,recipeRevision:revision,dietKeys:card.proposedDiets,componentKeys:card.components,proteinKeys:card.proteins,
 componentCoverageVerified:true,panels,saveEvidence:{measuredServingG:null,releaseReview:'Verified ingredient measures and matched USDA panels for the NC Extension edition.',retail},
 assemblyPortionBound:{kind:'fixed-edible-assembly-v1',sourceUrl:card.source,
 fixedEdibleInputsOnly:true,hasMassChangingPreparation:false,
 evidence:'One sealed refrigerated jar, no heating, draining or external water; all liquid, chia, fruit and sweetener are included. USDA volumes give an internal cap, not the recipe’s measured plated weight.'}}}};
const db={from:()=>({select:()=>({eq:()=>({order:()=>({limit:async()=>({data:[structuredClone(row)]})})})})})};
const {catalog,panelRegistry}=await readApprovedDailyCatalog(db,'es');
const current=catalog[0];
assert.equal(current.publishedServingReferenceG,408);
assert.equal(current.saveEvidence.measuredServingG,null);
assert.equal(current.imageIllustrative,true);
assert.deepEqual(current.dietKeys,['vegetarian']);
assert.deepEqual(current.styleKeys,card.proposedStyles);
assert.equal(matchesRecipeExclusions(current.componentKeys,['almond']),true);
assert.equal(matchesRecipeExclusions(current.componentKeys,['greek-yogurt']),true);
const n=createReviewer(panels)({ingredients,servings:1});
const proof=createSaveEvidence(panels)(current,ingredients,1,n);
for(const [k,v] of Object.entries(n))assert.ok(Math.abs(v-card.nutrientsPerServing[k])<1e-6,k);
assert.ok(Math.abs(proof.extendedNutrition.sodium.value-card.nutrientsPerServing.sodium)<1e-6);
assert.equal(proof.grocery.items.find(i=>i.productKey==='catalog:170894').amount,122.5);
assert.equal(proof.extendedNutrition['added-sugar']?.value??null,null);
const members=['breakfast','lunch','dinner','snack'].map((slot,i)=>({...current,slots:[slot],recipeId:'d035de80-1bde-442f-8975-00000000000'+i}));
const goals={calories:1800,protein:95,carbs:210,fat:65};
const compose=createDailyReviewedMaterializer({reviewedPanelRegistry:panelRegistry,eligibleEditorialCatalog:members,preferenceRevision:'offline',requireGoalFit:false});
const choices=members.map((r,i)=>({recipeId:r.recipeId,recipeRevision:r.recipeRevision,multiplier:i===3?.75:1}));
assert.equal(compose({choices,currentPreferenceRevision:'offline',goal:goals}).meals[0].measuredServingG,null);
choices[0].multiplier=1.25;
assert.throws(()=>compose({choices,currentPreferenceRevision:'offline',goal:goals}),/portion_reference_over_limit/);
if(process.argv.includes('--emit-staged-row'))console.log(JSON.stringify(row));
else if(process.argv.includes('--emit-save-proof'))console.log(JSON.stringify(proof));
else console.log(JSON.stringify({id:card.id,calculatedNutrition:card.nutrientsPerServing,servingG:null,internalBoundG:408}));
