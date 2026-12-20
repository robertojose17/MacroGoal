import {test} from 'node:test';
import assert from 'node:assert/strict';
import {triageLibrary,groupLibrarySources} from '../scripts/qa-recipe-library-triage.mjs';
const raw=(id,title,patch={})=>({id,title,servings:4,source_url:'https://www.publisher.example/recipe/',
 image_url:'https://d.example/photos/one.webp',legacy_usda:true,tags:['Sheet Pan','dinner'],
 inputs:[{name:'sirloin steaks',amount:'2 (14 oz each)',calories:2}],...patch});
test('a legacy badge cannot clear a suspect serving or approve a recipe',()=>{
 const [r]=triageLibrary([raw('1','Steaks')]);
 assert.ok(r.legacyUsdaBadge);
 assert.deepEqual(r.flags,['implausible-main-ingredient-calories']);
 assert.deepEqual(r.potentialSlots,['dinner']);
 assert.deepEqual(r.potentialStyles,['one-pan-meals']);
 assert.equal(r.approveForPlanning,false);
});
test('source-path clusters flag possible duplicates and preserve each identity',()=>{
 const rows=triageLibrary([raw('one','One'),raw('two','Two',{source_url:'https://publisher.example/recipe?tracking=A'}),
   raw('three','Three',{source_url:null,inputs:[{name:'pasta',amount:'to taste'}]})]);
 const out=groupLibrarySources(rows);
 assert.equal(out.distinctSourcePaths,1);
 assert.deepEqual(out.sharedSourcePaths[0].entries.map(r=>r.id),['one','two']);
 assert.deepEqual(rows[2].flags,['no-traceable-link','ingredient-amount-needs-source']);
 assert.throws(()=>triageLibrary([raw('repeat','One'),raw('repeat','Two')]),/invalid_library_export/);
});
