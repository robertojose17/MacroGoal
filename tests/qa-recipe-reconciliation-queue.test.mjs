import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRecipeReconciliationQueue} from '../scripts/qa-recipe-reconciliation-queue.mjs';

const row=(id,overrides={})=>({id,title:'Example',source_url:'https://example.test/cook/example/',
 image_url:'https://example.test/image.webp',servings:2,tags:[],calories:'250',
 inputs:[{name:'Oats',amount:'500 g',calories:500}],...overrides});
test('shared canonical path is independent of identical import details',()=>{
 const a=row('a'),b=row('b',{source_url:'https://www.example.test/cook/example?campaign=1',title:'Demo title'}),
  c=row('c',{inputs:[{name:'Oats',amount:'400 g',calories:400}]});
 const {entries,sharedSourceFamilies,exactLegacyInputFamilies,verifiedByThisAudit}=buildRecipeReconciliationQueue([a,b,c]);
 assert.equal(sharedSourceFamilies,1);
 assert.equal(exactLegacyInputFamilies,1);
 assert.equal(verifiedByThisAudit,0);
 assert.deepEqual(entries.map(r=>r.identicalInputGroupSize),[2,2,1]);
 assert.ok(entries.every(r=>r.sourceReviewGroupSize===3&&r.status==='unverified'));
 assert.equal(entries[2].calorieReconciliation.absoluteDifference,50);
 assert.equal(entries[2].priority,'calorie-disagreement');
});
test('no false official weight or published calorie conclusion from missing legacy values',()=>{
 const r=row('a',{prep_time_minutes:8,source_url:'https://example.test/gallery/all-recipes',
  title:'Slow Cooker Example',inputs:[{name:'Chicken breast',amount:'12 oz',calories:3},{name:'Almond milk',amount:'optional',calories:null},
   {name:'Soy milk',amount:'1 cup',calories:39}]});
 const {entries:[a]}=buildRecipeReconciliationQueue([r]);
 assert.equal(a.priority,'critical-calorie-check');
 assert.equal(a.calorieReconciliation,null);
 assert.deepEqual(a.watchlist,['animal-protein','soy-review','nuts-review']);
 assert.deepEqual(a.styleReview,['slow-cooker']);
 assert.ok(a.flags.includes('verify-exact-recipe-not-collection'));
 assert.ok(a.flags.includes('prep-time-is-not-total-time'));
 assert.ok(a.flags.includes('yield-or-retained-amount-needs-source'));
 assert.equal(a.status,'unverified');
});
test('invalid catalog exports fail closed and unknown links remain review work',()=>{
 assert.throws(()=>buildRecipeReconciliationQueue([row('a'),row('a')]),/invalid_library_export/);
 const x=row('x',{source_url:null,inputs:[],calories:null});
 const {entries:[a],flagCounts}=buildRecipeReconciliationQueue([x]);
 assert.equal(a.sourceKey,null);
 assert.equal(a.priority,'find-exact-publication');
 assert.equal(a.calorieReconciliation,null);
 assert.equal(flagCounts['no-ingredient-detail'],1);
});
