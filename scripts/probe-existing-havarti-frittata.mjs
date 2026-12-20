import assert from 'node:assert/strict';
import {contentPinnedPanel} from './library-nutrition-evidence.mjs';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {readApprovedDailyCatalog} from '../supabase/functions/generate-meal-plan/onboarding-preview/approved-daily-registry.mjs';
import {createReviewer} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-nutrient-refs.mjs';
import {createSaveEvidence} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-save-evidence.mjs';

const dir=new URL('../docs/reviewed-recipe-expansion/library-reconciliation/',import.meta.url);
const card=JSON.parse(readFileSync(new URL('havarti-air-fryer-frittata.json',dir),'utf8'));
const art=readFileSync(new URL('havarti-air-fryer-frittata.webp',dir));
const hash=createHash('sha256').update(art).digest('hex');
assert.equal(hash,'ca74c6e6800e1763009f5b522d56fc467abfe84821229795f6fee3311ddb262c');
assert.equal(card.draftOnly,true);
assert.equal(card.currentLibraryPhotoApproved,false);
assert.equal(card.totalMinutes,45);
assert.ok(!card.proposedStyles.includes('under-30-minutes'));
const revision='existing-havarti-frittata-qa-1';
const panels=card.ingredients.map(a=>contentPinnedPanel({kind:a.kind,ref:a.ref,revision:a.revision,panel_g:a.basisG,values:a.values,extended:a.extended}));
const ingredients=panels.map((a,i)=>({kind:a.kind,ref:a.ref,revision:a.revision,grams:card.ingredients[i].batchGrams/card.sourceServings,panelGrams:a.panel_g}));
const name={en:'Air Fryer Spinach, Pepper and Havarti Frittata',es:'Frittata de espinaca, pimiento y Havarti en freidora de aire'};
const retail=card.ingredients.map((a,i)=>({ingredientIndex:i,ingredientRef:a.ref,ingredientKind:a.kind,ingredientRevision:ingredients[i].revision,
 productKey:(a.kind==='label'?'gtin:':'catalog:')+a.ref,name:a.es,brand:a.brand,amount:ingredients[i].grams,unit:'g',amountEvidence:a.amountEvidence}));
const row={recipe_id:card.id,review_revision:revision,available:true,reviewed_at:'2026-12-20T18:39:00Z',canonical_source_url:card.canonicalSource,
 title_es:name.es,title_en:name.en,image_url:'https://fixture.invalid/staged/frittata.webp',
 image_license_reference:'Macro Goal staged AI illustration, SHA-256 '+hash,
 slots:card.proposedSlots,styles:card.proposedStyles,ingredients,evidence:{imageProof:{kind:'illustration'},
 daily_review_v1:{version:1,recipeRevision:revision,dietKeys:card.proposedDiets,componentKeys:card.components,
  proteinKeys:['egg'],componentCoverageVerified:true,panels,
  saveEvidence:{measuredServingG:null,releaseReview:'fixture only; illustration not hosted',retail},closedInputCookingPortionBound:{
   kind:'closed-edible-inputs-equal-batch-split-v1',sourceUrl:card.canonicalSource,fixedEdibleInputsOnly:true,
   allCookingLiquidsAndFatIncluded:true,noExternalAbsorptionOrUnlistedAdditions:true,equalSplitOfEntireCookedYield:true,
   sourceBatchServings:card.sourceServings,totalEdibleInputG:card.ingredients.reduce((s,x)=>s+x.batchGrams,0),
   evidence:'Source pan-baked frittata with all spray, seasoning, and ingredients quantified in this edition; one equal quarter of the entire cooked yield.'}}}};
const db={from:()=>({select:()=>({eq:()=>({order:()=>({limit:async()=>({data:[structuredClone(row)]})})})})})};
for(const lang of ['es','en']){
 const {catalog}=await readApprovedDailyCatalog(db,lang);
 assert.equal(catalog.length,1);
 const recipe=catalog[0];
 assert.equal(recipe.recipeId,card.id);
 assert.equal(recipe.publishedServingReferenceG,181);
 assert.equal(recipe.saveEvidence.measuredServingG,null);
 assert.equal(recipe.saveEvidence.displayName,name[lang]);
 assert.equal(recipe.imageIllustrative,true);
 assert.deepEqual(recipe.dietKeys,['vegetarian']);
 const n=createReviewer(panels)({ingredients,servings:1});
 for(const [k,v] of Object.entries(n))assert.ok(Math.abs(v-card.modelPerServing[k])<1e-7,k);
 const proof=createSaveEvidence(panels)(recipe,ingredients,1,n);
 assert.ok(Math.abs(proof.extendedNutrition.sodium.value-749.422)<1e-7);
 assert.deepEqual(proof.grocery.items.filter(i=>i.productKey.startsWith('gtin:')).map(i=>i.productKey),
 ['gtin:00093936680019','gtin:00093966004380','gtin:00013600020033']);
}
if(process.argv.includes("--emit-staged-row")){ console.log(JSON.stringify(row));process.exit(0); }
console.log(JSON.stringify({id:card.id,readyToPublish:false,exactNutrition:card.modelPerServing,portionUpperBoundG:181,illustrationSha256:hash}));
