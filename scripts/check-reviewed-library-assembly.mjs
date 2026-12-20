// Emits a review artifact or guarded SQL for an explicitly selected library
// recipe. It does not connect, execute writes, or approve a recipe on its own.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {contentPinnedPanel} from './library-nutrition-evidence.mjs';
import {readApprovedDailyCatalog} from '../supabase/functions/generate-meal-plan/onboarding-preview/approved-daily-registry.mjs';
import {createReviewer} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-nutrient-refs.mjs';
import {createSaveEvidence} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-save-evidence.mjs';
import {matchesRecipeExclusions} from '../supabase/functions/generate-meal-plan/onboarding-preview/owner-daily-policy.mjs';
const [slug,imagePath,action='summary']=process.argv.slice(2);
if(!slug||!/^[a-z0-9-]+$/.test(slug)||!imagePath||!['summary','--emit-row','--emit-sql'].includes(action))throw Error('Provide a reviewed card slug, pinned local illustration, and optional output mode.');
const path=new URL('../docs/reviewed-recipe-expansion/library-reconciliation/'+slug+'.json',import.meta.url);
const c=JSON.parse(readFileSync(path,'utf8'));
const gtin=/^[0-9]{14}$/;
// A source can have stale copied library cards. Permit one exact reviewed
// canonical ID only when the entire known sibling set remains unpublished.
const siblings=c.inactiveSourceSiblingIds??[];
assert.ok(Array.isArray(siblings)&&siblings.length<=64&&new Set(siblings).size===siblings.length);
assert.ok(siblings.every(id=>typeof id==='string'&&id!==c.id&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id)));
assert.ok(!siblings.length||c.source===c.legacySource);
const slots=['breakfast','lunch','dinner','snack'];
const core=['calories','protein','carbs','fat','fiber'];
const exactURL=(s)=>{const u=new URL(s);assert.equal(u.protocol,'https:');assert.ok(u.pathname.length>1&&!u.username&&!u.password);return u};
exactURL(c.source);
if(c.legacySource!==null)exactURL(c.legacySource);
assert.equal(c.status,'draft-only');
assert.match(c.id,/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/);
assert.match(c.revision,/^macrogoal-[a-z0-9-]{15,80}$/);
assert.ok(Number.isInteger(c.servings)&&c.servings>0&&c.servings<=48);
assert.ok(Number.isInteger(c.legacyServings)&&c.legacyServings>0&&Number.isFinite(c.legacyCalories));
assert.ok(c.slots.includes(c.mainSlot)&&c.slots.every(s=>slots.includes(s)));
assert.ok(c.edition.length>40&&c.boundEvidence.length>40);
assert.ok(c.boundKind==='assembly'||c.boundKind==='cooking');
assert.ok(c.prepMinutes===null||Number.isInteger(c.prepMinutes)&&c.prepMinutes>=0);
assert.ok(c.totalMinutes===null||Number.isInteger(c.totalMinutes)&&c.totalMinutes>=Number(c.prepMinutes));
assert.ok(!c.proposedStyles.includes('under-30-minutes')||c.totalMinutes!==null&&c.totalMinutes<30);
assert.ok(Array.isArray(c.inputs)&&c.inputs.length>=2&&c.inputs.length<=32);
assert.equal(createHash('sha256').update(readFileSync(imagePath)).digest('hex'),c.illustration.sha256);
for(const x of c.inputs){
 exactURL(x.source);
 assert.ok(x.kind==='usda'?/^[1-9][0-9]+$/.test(x.identity)&&x.brand===null:gtin.test(x.identity)&&x.brand);
 assert.ok(Number.isFinite(x.g)&&x.g>0&&x.basisG>0&&x.amountEvidence.length>12);
 assert.ok(core.every(k=>k==='fiber'&&x.values[k]===null||Number.isFinite(x.values[k])&&x.values[k]>=0));
}
const oldImageUrl='https://esgptfiofoaeguslgvcq.supabase.co/storage/v1/object/public/recipe-images/recipes/'+c.id+'.png';
const assetCommit=process.env.MACRO_GOAL_REVIEWED_ASSET_COMMIT??'';
const replacement=c.replacementAsset;
if(replacement!==undefined){
 assert.match(replacement,/^[a-z0-9-]+\.webp$/);
 if(action==='--emit-sql')assert.match(assetCommit,/^[0-9a-f]{40}$/);
}
const imageUrl=replacement
 ?(assetCommit?'https://raw.githubusercontent.com/robertojose17/MacroGoal/'+assetCommit+'/docs/reviewed-recipe-expansion/library-reconciliation/':'https://fixture.invalid/source/')+replacement
 :oldImageUrl;
const panels=c.inputs.map(a=>contentPinnedPanel({kind:a.kind,ref:a.identity,revision:a.revision,panel_g:a.basisG,values:a.values,extended:a.extended}));
const ingredients=panels.map((p,i)=>({kind:p.kind,ref:p.ref,revision:p.revision,grams:c.inputs[i].g/c.servings,panelGrams:p.panel_g}));
const retail=c.inputs.map((a,i)=>({ingredientIndex:i,ingredientRef:a.identity,ingredientKind:a.kind,ingredientRevision:ingredients[i].revision,
 productKey:(a.kind==='label'?'gtin:':'catalog:')+a.identity,name:a.es,brand:a.brand,amount:ingredients[i].grams,unit:'g',amountEvidence:a.amountEvidence}));
const bound={sourceUrl:c.source,fixedEdibleInputsOnly:true,evidence:c.boundEvidence};
const portion=c.boundKind==='assembly'?{assemblyPortionBound:{...bound,kind:'fixed-edible-assembly-v1',hasMassChangingPreparation:false}}:
 {closedInputCookingPortionBound:{...bound,kind:'closed-edible-inputs-equal-batch-split-v1',allCookingLiquidsAndFatIncluded:true,
 noExternalAbsorptionOrUnlistedAdditions:true,equalSplitOfEntireCookedYield:true,sourceBatchServings:c.servings,totalEdibleInputG:c.inputs.reduce((t,x)=>t+x.g,0)}};
const row={recipe_id:c.id,review_revision:c.revision,available:true,reviewed_at:'2026-12-20T19:25:00Z',canonical_source_url:c.source,
 title_es:c.nameEs,title_en:c.nameEn,image_url:imageUrl,image_license_reference:'Original Macro Goal illustration: '+c.illustration.sha256,
 slots:c.slots,styles:c.proposedStyles,steps_en:c.stepsEn,steps_es:c.stepsEs,ingredients,
 evidence:{imageProof:c.illustration,sourceVariant:c.edition,daily_review_v1:{version:1,recipeRevision:c.revision,dietKeys:c.proposedDiets,
 componentKeys:c.components,proteinKeys:c.proteins,componentCoverageVerified:true,panels,
 saveEvidence:{measuredServingG:null,releaseReview:'Food state, source measures, portion and full panel reconciliation checked.',retail},...portion}}};
const db={from:()=>({select:()=>({eq:()=>({order:()=>({limit:async()=>({data:[structuredClone(row)]})})})})})};
const {catalog}=await readApprovedDailyCatalog(db,'es');
assert.equal(catalog.length,1);
const item=catalog[0], expected=Math.ceil(c.inputs.reduce((t,x)=>t+x.g/c.servings,0));
assert.equal(item.publishedServingReferenceG,expected);
assert.equal(item.saveEvidence.measuredServingG,null);
assert.equal(item.imageIllustrative,true);
assert.deepEqual(item.dietKeys,c.proposedDiets);
assert.deepEqual(item.styleKeys,c.proposedStyles);
for(const x of ['egg','wheat','milk','almond','tree-nut','blueberries','honey','sesame','garlic','onion','beef','chicken'].filter(x=>c.components.includes(x)))
 assert.equal(matchesRecipeExclusions(item.componentKeys,[x]),true);
const reviewed=createReviewer(panels)({ingredients,servings:1});
const proof=createSaveEvidence(panels)(item,ingredients,1,reviewed);
for(const [k,v] of Object.entries(reviewed)) if(v===null)assert.equal(c.nutritionPerServing[k],null);else assert.ok(Math.abs(v-c.nutritionPerServing[k])<1e-6,k);
assert.ok(Math.abs(proof.extendedNutrition.sodium.value-c.nutritionPerServing.sodium)<1e-6);
const snapshotNutrition=Object.fromEntries(core.map(k=>[k,reviewed[k]===null?null:Number(reviewed[k].toFixed(6))]));
if(action==='--emit-row')console.log(JSON.stringify(row));
else if(action==='summary')console.log(JSON.stringify({recipeId:c.id,draftOnly:true,canonicalSource:c.source,portionBoundG:expected,nutrition:c.nutritionPerServing,imageSha:c.illustration.sha256}));
else {
 const q=(y)=>"'"+String(y).replaceAll("'","''")+"'";
 const j=(y)=>q(JSON.stringify(y))+'::jsonb';
 const a=(y)=>'array['+y.map(q).join(',')+']::text[]';
 const id=q(c.id)+'::uuid',src=q(c.source),im=q(imageUrl),rev=q(c.revision);
 const siblingArray=siblings.length?'array['+siblings.map(q).join(',')+']::uuid[]':null;
 const siblingGuard=siblingArray?
  `and (select count(*) from public.recipes z where z.id=any(${siblingArray}) and z.source_url=${src}
     and z.nutrition_review_state='pending' and z.verified_nutrition_snapshot is null
     and not exists (select 1 from public.onboarding_recipe_catalog_v1 t where t.recipe_id=z.id))=${siblings.length}
   and not exists (select 1 from public.recipes z where z.id<>r.id and z.source_url=${src} and not(z.id=any(${siblingArray})))`:
  `and not exists (select 1 from public.recipes z where z.id<>r.id and z.source_url=${src})`;

 if(c.servings!==1&&c.inputs.some(x=>x.kind==='label'))throw Error('Mixed-source library writes require normalized single-serving input under the existing approval contract.');
 const stored=c.inputs.map((x,i)=>({name:x.name,name_es:x.es,unit:'g',grams:x.g,amount:x.g+' g',
 ...Object.fromEntries(core.map(k=>[k,x.values[k]===null?null:x.values[k]*x.g/x.basisG])),
 ...(x.kind==='label'?{gtin:x.identity,brand:x.brand,nutrition_status:'label_rounded'}:{usda_fdc_id:Number(x.identity),nutrition_status:'reference'}),
 panel_revision:ingredients[i].revision}));
 const snap={revision:c.revision,sourceUrl:c.source,source_recipe_servings:c.sourceServings??c.servings,serving_count:c.servings,serving_grams:null,
  prep_minutes:c.prepMinutes,total_minutes:c.totalMinutes,imageIllustrative:true,nutrition_per_serving:snapshotNutrition,
  extended_nutrition:{'added-sugar':{value:null,unit:'g',status:'unknown'},...proof.extendedNutrition}};
 console.log(`with guarded as (
 select r.id from public.recipes r where r.id=${id} and r.title=${q(c.existingTitle)} and r.source_url ${c.legacySource===null?'is null':'='+q(c.legacySource)} and r.image_url=${q(oldImageUrl)}
 and r.servings=${c.legacyServings} and r.calories_per_serving=${c.legacyCalories} and r.nutrition_review_state='pending' and r.verified_nutrition_snapshot is null
 and not exists (select 1 from public.onboarding_recipe_catalog_v1 z where z.recipe_id=r.id or z.canonical_source_url=${src} or z.source_url=${src})
 ${siblingGuard} for update
), added as (
 insert into public.onboarding_recipe_catalog_v1
 (recipe_id,origin,canonical_source_url,evidence,source_url,image_url,image_license_reference,reviewed_at,title_en,title_es,steps_en,steps_es,slots,styles,ingredients,available,review_revision)
 select id,'library',${src},${j(row.evidence)},${src},${im},${q(row.image_license_reference)},now(),${q(c.nameEn)},${q(c.nameEs)},${j(c.stepsEn)},${j(c.stepsEs)},${a(c.slots)},${a(c.proposedStyles)},${j(ingredients)},true,${rev} from guarded
 returning recipe_id,review_revision
), corrected as (
 update public.recipes r set source_url=${src},source_name=${q(c.publisher)},image_url=${im},servings=${c.servings},prep_time_minutes=${c.prepMinutes===null?'r.prep_time_minutes':c.prepMinutes},
 ${core.map(k=>k+'_per_serving='+snapshotNutrition[k]).join(',')},ingredients=${j(stored)},instructions=${j(c.stepsEn)},
 tags=${a([...c.slots,...c.proposedDiets,...c.proposedStyles])},meal_type=${q(c.mainSlot)},verified=true,
 usda_verified=${c.inputs.every(x=>x.kind==='usda')},nutrition_review_state='verified',verified_nutrition_snapshot=${j(snap)},updated_at=now()
 from added a where r.id=a.recipe_id returning r.id,r.calories_per_serving,r.protein_per_serving,r.nutrition_review_state,a.review_revision
) select * from corrected;`);
}
