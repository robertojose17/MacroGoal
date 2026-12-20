import {MAX_REVIEWED_DAILY_RECIPES} from './reviewed-catalog-limits.mjs';
import {createReviewer} from './reviewed-nutrient-refs.mjs';
import {createSaveEvidence} from './reviewed-save-evidence.mjs';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const slots=new Set(['breakfast','lunch','dinner','snack']);
const text=(x,m)=>typeof x==='string'&&x===x.trim()&&x.length>0&&x.length<=m;
const keys=a=>Array.isArray(a)&&new Set(a).size===a.length&&a.every(s=>/^[a-z0-9][a-z0-9_-]{0,79}$/.test(s));
const positive=x=>typeof x==='number'&&Number.isFinite(x)&&x>0;
const https=x=>{try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}};
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?
  Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
// Fixed edible inputs can establish a conservative served-mass ceiling
// without claiming a measured cooked weight. Accept only explicit editorial
// proof that all retained matter was included in the ingredients.
function portionReference(d, row) {
 const assembly = d.assemblyPortionBound;
 const cook = d.closedInputCookingPortionBound;
 if (assembly === undefined && cook === undefined)
   return positive(d.publishedServingReferenceG) ? d.publishedServingReferenceG : null;
 if (assembly !== undefined && cook !== undefined) return null;
 const bound = assembly !== undefined ? assembly : cook;
 if (!bound || typeof bound !== 'object' || Array.isArray(bound) ||
     bound.sourceUrl !== row.canonical_source_url || !text(bound.evidence,400) ||
     bound.fixedEdibleInputsOnly !== true ||
     !(d.publishedServingReferenceG === undefined || d.publishedServingReferenceG === null) ||
     d.saveEvidence?.measuredServingG !== null ||
     !Array.isArray(row.ingredients) || !row.ingredients.length || !row.ingredients.every(x=>positive(x?.grams))) return null;
 if (assembly !== undefined) {
   if (bound.kind !== 'fixed-edible-assembly-v1' || bound.hasMassChangingPreparation !== false) return null;
 } else if (bound.kind !== 'closed-edible-inputs-equal-batch-split-v1' ||
            bound.allCookingLiquidsAndFatIncluded !== true ||
            bound.noExternalAbsorptionOrUnlistedAdditions !== true ||
            bound.equalSplitOfEntireCookedYield !== true ||
            !Number.isInteger(bound.sourceBatchServings) || bound.sourceBatchServings < 1 ||
            !positive(bound.totalEdibleInputG)) return null;
 const grams = row.ingredients.reduce((total,x)=>total+x.grams,0);
 // Cross-check the authored batch bound against the exact per-recipe panel bases;
 // a serving-size mistake cannot create a smaller cap.
 if (cook !== undefined) {
   const reconstructed = grams * bound.sourceBatchServings;
   if (!Number.isFinite(reconstructed) || Math.abs(reconstructed - bound.totalEdibleInputG) > 0.1) return null;
   return Math.ceil(Math.max(grams,bound.totalEdibleInputG/bound.sourceBatchServings));
 }
 return positive(grams) ? Math.ceil(grams) : null;
}
const fields='recipe_id,review_revision,available,reviewed_at,canonical_source_url,image_url,image_license_reference,title_en,title_es,slots,styles,ingredients,evidence';

export async function readApprovedDailyCatalog(serviceDb,language='en'){
 const {data,error}=await serviceDb.from('onboarding_recipe_catalog_v1').select(fields)
   .eq('available',true).order('recipe_id',{ascending:true}).limit(MAX_REVIEWED_DAILY_RECIPES+1);
 if(error||!Array.isArray(data)||data.length>MAX_REVIEWED_DAILY_RECIPES)throw Error('verified_plan_unavailable');
 const panelMap=new Map(), recipeIds=new Set();
 const catalog=[];
 for(const row of data){
   const d=row?.evidence?.daily_review_v1;
   // Rows from older catalog contracts are not published in this planner.
   if(!d)continue;
   const name=language==='es'?row.title_es:row.title_en;
   const referenceG=portionReference(d,row);
   if(d.version!==1||row.available!==true||!uuid.test(row.recipe_id??'')||recipeIds.has(row.recipe_id)||
      !text(row.review_revision,100)||d.recipeRevision!==row.review_revision||
      !text(row.reviewed_at,64)||!Number.isFinite(Date.parse(row.reviewed_at))||
      !https(row.canonical_source_url)||!https(row.image_url)||!text(row.image_license_reference,400)||
      !text(name,200)||!Array.isArray(row.slots)||!row.slots.length||
      !row.slots.every(slot=>slots.has(slot))||new Set(row.slots).size!==row.slots.length||
      !keys(row.styles)||!keys(d.dietKeys)||!keys(d.componentKeys)||!d.componentKeys.length||
      !keys(d.proteinKeys)||d.componentCoverageVerified!==true||
      !positive(referenceG)||!Array.isArray(row.ingredients)||!row.ingredients.length||row.ingredients.length>50||
      !Array.isArray(d.panels)||!d.panels.length||d.panels.length>50)
       throw Error('verified_plan_unavailable');
   recipeIds.add(row.recipe_id);
   for(const panel of d.panels){
     const key=JSON.stringify([panel.kind,panel.ref,panel.revision]);
     const prior=panelMap.get(key);
     if(prior&&JSON.stringify(canonical(prior))!==JSON.stringify(canonical(panel)))
       throw Error('verified_plan_unavailable');
     panelMap.set(key,panel);
   }
   const recipe={recipeId:row.recipe_id,recipeRevision:row.review_revision,reviewState:'verified',
     imageUrl:row.image_url,...(row.evidence?.imageProof?.kind==='illustration'?{imageIllustrative:true}:{}),slots:row.slots,styleKeys:row.styles,ingredients:row.ingredients,
     dietKeys:d.dietKeys,componentKeys:d.componentKeys,proteinKeys:d.proteinKeys,componentCoverageVerified:true,
     publishedServingReferenceG:referenceG,
     saveEvidence:{...d.saveEvidence,displayName:name}};
   // Prove recipe can save and grocery has exact versioned ingredient identities.
   const review=createReviewer(d.panels);
   createSaveEvidence(d.panels)(recipe,recipe.ingredients,1,review({ingredients:recipe.ingredients,servings:1}));
   catalog.push(recipe);
 }
 return {reviewRegistryVersion:1,catalog,panelRegistry:[...panelMap.values()]};
}
