import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createReviewer} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-nutrient-refs.mjs';
import {createSaveEvidence} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-save-evidence.mjs';

// Evidence-only fixture. Source links and unresolved consumed-weight/photo gates
// are in docs/reviewed-planner-air-fryer-tofu-candidate.md. Never seed the catalog.
const rows=[
 ['label','00025484006577',91,454,[130,14,2,7,2,10]],
 ['usda','171413',100,13.5,[884,0,0,100,0,2]],
 ['usda','172473',100,14.2,[57,9.05,5.59,.3,.7,3598]],
 ['usda','169698',100,12,[381,.26,91.27,.05,.9,9]],
 ['usda','171325',100,1.55,[331,16.55,72.73,.73,9,60]],
 ['usda','171329',100,1.15,[282,14.14,53.99,12.89,34.9,68]],
 ['label','00013600000127',.7,.7,[0,0,0,0,0,280]],
];
const revision='air-fryer-tofu-editorial-fixture';
const ingredients=rows.map(([kind,ref,panelGrams,grams])=>({kind,ref,panelGrams,grams:grams/4,revision}));
const keys=['calories','protein','carbs','fat','fiber'];
const panels=rows.map(([kind,ref,panel_g,,values])=>({kind,ref,panel_g,revision,
 values:Object.fromEntries(keys.map((k,i)=>[k,values[i]])),
 extended:{sodium:{unit:'mg',value:values[5],status:kind==='label'?'label_rounded':'quantified'},
  ...(ref==='00025484006577'?{calcium:{unit:'mg',value:90,status:'label_rounded'}}:{})}
}));
const review=createReviewer(panels);
const snapshot=(ins=ingredients,ps=panels)=>{
 const nutrition=createReviewer(ps)({ingredients:ins,servings:1});
 const retail=ins.map((x,i)=>({ingredientIndex:i,ingredientRef:x.ref,ingredientKind:x.kind,
  ingredientRevision:x.revision,productKey:x.kind==='label'?'gtin:'+x.ref:'catalog:'+x.ref,
  name:'Ingredient '+i,brand:x.kind==='label'?(i===0?'Nasoya':'Diamond Crystal'):null,
  unit:'g',amount:x.grams,amountEvidence:'Uncooked editorial model fixture'}));
 return createSaveEvidence(ps)({saveEvidence:{displayName:'Air fryer tofu',releaseReview:revision,
  measuredServingG:null,retail}},ins,1,nutrition);
};
test('quarter-batch arithmetic uses the exact label, weights and prep matches, not the publisher estimate',()=>{
 const n=review({ingredients,servings:1});
 assert.deepEqual(keys.map(k=>Number(n[k].toFixed(2))),[207.52,17.9,5.87,12.16,2.68]);
 assert.throws(()=>review({ingredients:[{...ingredients[0],panelGrams:100},...ingredients.slice(1)],servings:1}),/serving basis mismatch/);
});
test('finished weight and partial nutrients remain unknown; only reviewed sodium values are summed',()=>{
 const x=snapshot();
 assert.equal(x.measuredServingG,null);
 assert.equal(x.extendedNutrition.sodium.value.toFixed(2),'210.97');
 assert.equal(x.extendedNutrition.calcium.value,null);
 assert.equal(x.extendedNutrition.calcium.status,'partial');
});
