#!/usr/bin/env node
// Read-only intersection audit for reviewed catalog metadata. This counts
// distinct candidates, not nutritional feasibility or native app readiness.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {matchesRecipeExclusions,readDailyPolicy} from '../supabase/functions/generate-meal-plan/onboarding-preview/owner-daily-policy.mjs';
import {reviewedStyleKeys} from '../supabase/functions/generate-meal-plan/onboarding-preview/reviewed-style-keys.mjs';

const slots=['breakfast','lunch','dinner','snack'];
const diets=['vegetarian','vegan','gluten-free','dairy-free','halal','nut-free'];
const styles=['air-fryer','meal-prep','under-30-minutes','one-pan-meals','slow-cooker','instant-pot','easy-recipes','freezer-friendly'];
export const MIN_DISTINCT_RECIPES_PER_INTERSECTION=15;
export const referenceProfiles=[
 {id:'unrestricted'}, ...diets.map(diet=>({id:diet,dietary_restrictions:[diet]})),
 ...styles.map(style=>({id:style,recipe_styles:[style]})),
 {id:'vegetarian-no-soy',dietary_restrictions:['vegetarian'],disliked_foods:'soy'},
 {id:'vegan-no-soy',dietary_restrictions:['vegan'],disliked_foods:'soy'},
 {id:'vegan-no-soy-air-fryer',dietary_restrictions:['vegan'],disliked_foods:'soy',recipe_styles:['air-fryer']},
 {id:'vegan-dairy-free-gluten-free-nut-free',dietary_restrictions:['vegan','dairy-free','gluten-free','nut-free']},
 {id:'halal-dairy-free-meal-prep',dietary_restrictions:['halal','dairy-free'],recipe_styles:['meal-prep']},
];
const list=value=>Array.isArray(value)&&value.every(x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]*$/.test(x));
export function measureReviewedCoverage(rows,prefs,{minimum=MIN_DISTINCT_RECIPES_PER_INTERSECTION}={}){
 if(!Array.isArray(rows)||!Number.isInteger(minimum)||minimum<1)throw Error('invalid_catalog_coverage_input');
 const {policy}=readDailyPolicy(prefs);
 const explicitStyles=reviewedStyleKeys(prefs.recipe_styles);
 const ids=new Set();
 for(const row of rows){
   if(!row||typeof row.id!=='string'||!row.id||ids.has(row.id)||
      ![row.slots,row.dietKeys,row.componentKeys,row.styleKeys,row.proteinKeys].every(list)||
      !row.slots.length||!row.slots.every(s=>slots.includes(s))||
      !row.componentKeys.length||typeof row.componentCoverageVerified!=='boolean')
     throw Error('invalid_catalog_coverage_row');
   ids.add(row.id);
 }
 if(prefs.recipe_styles?.some(style=>!explicitStyles.includes(style)))throw Error('unsupported_coverage_style');
 if(prefs.protein_preferences?.some(protein=>!policy.preferredProteinKeys.includes(protein)))throw Error('unsupported_coverage_protein');
 const eligible=rows.filter(row=>
   policy.requiredDietKeys.every(key=>row.dietKeys.includes(key))&&
   (!policy.excludedFoodKeys.length||row.componentCoverageVerified)&&
   !matchesRecipeExclusions(row.componentKeys,policy.excludedFoodKeys)&&
   explicitStyles.every(key=>row.styleKeys.includes(key))&&
   policy.preferredProteinKeys.every(key=>row.proteinKeys.includes(key)));
 const pool=Object.fromEntries(slots.map(slot=>[slot,eligible.filter(r=>r.slots.includes(slot))]));
 // Augmenting-path matching ensures a recipe with multiple tags fills at most
 // one slot; nonempty slot counts alone cannot establish a complete day.
 const assigned=new Map();
 function trySlot(slot,seen){
   for(const row of pool[slot]){
     if(seen.has(row.id))continue;
     seen.add(row.id);
     const otherSlot=assigned.get(row.id);
     if(!otherSlot||trySlot(otherSlot,seen)){
       assigned.set(row.id,slot);
       return true;
     }
   }
   return false;
 }
 const distinctSlotsFilled=slots.filter(s=>trySlot(s,new Set())).length;
 return {eligible:eligible.length,remainingToMinimum:Math.max(0,minimum-eligible.length),
   slots:Object.fromEntries(slots.map(slot=>[slot,pool[slot].length])),
   distinctSlotsFilled,canFillDayBeforeMacroCheck:distinctSlotsFilled===slots.length};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const rows=JSON.parse(readFileSync(process.argv[2],'utf8'));
 const profiles=process.argv[3]?JSON.parse(readFileSync(process.argv[3],'utf8')):referenceProfiles;
 console.log(JSON.stringify({activeReviewedRows:rows.length,goalDistinctPerIntersection:MIN_DISTINCT_RECIPES_PER_INTERSECTION,
   filterSemantics:'Counting every selected audited tag together; runtime treats cooking style and protein as preferences, not hard dietary restrictions.',
   notProven:'portion sizes, numeric macros, UI, iPhone',
   profiles:profiles.map(p=>({id:p.id,...measureReviewedCoverage(rows,p)}))},null,2));
}
