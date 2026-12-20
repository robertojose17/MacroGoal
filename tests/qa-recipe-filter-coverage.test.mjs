import {test} from 'node:test';
import assert from 'node:assert/strict';
import {measureReviewedCoverage} from '../scripts/qa-recipe-filter-coverage.mjs';

const meal=(id,slots,patch={})=>({id,slots,dietKeys:['vegan','vegetarian','dairy-free'],
 styleKeys:['air-fryer','under-30-minutes'],componentKeys:['fava-tofu'],
 proteinKeys:['fava-tofu'],componentCoverageVerified:true,...patch});

test('counts intersections, never adds independent filter totals',()=>{
 const rows=[meal('good',['lunch']),meal('soy',['dinner'],{componentKeys:['tofu']}),
   meal('slow',['breakfast'],{styleKeys:['slow-cooker']}),
   meal('chicken',['dinner'],{dietKeys:['dairy-free'],componentKeys:['chicken']}),
   meal('partial',['snack'],{componentCoverageVerified:false})];
 assert.equal(measureReviewedCoverage(rows,{dietary_restrictions:['vegan','dairy-free'],
  disliked_foods:'soy',recipe_styles:['air-fryer','under-30-minutes']}).eligible,1);
 assert.equal(measureReviewedCoverage(rows,{}).remainingToMinimum,10);
 assert.equal(measureReviewedCoverage(rows,{protein_preferences:['fava-tofu']}).eligible,5);
});

test('a meal can count once even when eligible in several slots',()=>{
 const rows=[meal('one',['breakfast','lunch']),meal('two',['dinner']),meal('three',['snack'])];
 const report=measureReviewedCoverage(rows,{dietary_restrictions:['vegan']});
 assert.deepEqual(report.slots,{breakfast:1,lunch:1,dinner:1,snack:1});
 assert.equal(report.distinctSlotsFilled,3);
 assert.equal(report.canFillDayBeforeMacroCheck,false);
 assert.equal(measureReviewedCoverage([...rows,meal('four',['breakfast'])],{}).canFillDayBeforeMacroCheck,true);
});

test('duplicates and unknown filters cannot silently inflate audit counts',()=>{
 const row=meal('duplicate',['snack']);
 assert.throws(()=>measureReviewedCoverage([row,row],{}),/invalid_catalog_coverage_row/);
 assert.throws(()=>measureReviewedCoverage([row],{recipe_styles:['instant-fryer']}),/unsupported_coverage_style/);
 assert.throws(()=>measureReviewedCoverage([row],{disliked_foods:'plethora123'}),/unsupported_saved_restriction/);
});

test('requires 15 distinct filtered recipes without implying a complete day',()=>{
 const prefs={dietary_restrictions:['vegan','dairy-free'], recipe_styles:['air-fryer','under-30-minutes'], disliked_foods:'soy'};
 const batch=Array.from({length:15},(_,i)=>meal('dish-'+i,['lunch']));
 const excluded=meal('excluded',['breakfast'],{componentKeys:['soy']});
 assert.equal(measureReviewedCoverage([...batch.slice(0,14),excluded],prefs).remainingToMinimum,1);
 const report=measureReviewedCoverage([...batch,excluded],prefs);
 assert.equal(report.eligible,15);
 assert.equal(report.remainingToMinimum,0);
 assert.equal(report.canFillDayBeforeMacroCheck,false);
});
