import {test} from 'node:test';
import assert from 'node:assert/strict';
import {contentPinnedPanel} from '../scripts/library-nutrition-evidence.mjs';

test('identical evidence uses the same immutable revision regardless of key order and ingredient amounts',()=>{
 const init={kind:'usda',ref:'171287',revision:'sr-legacy-2018-04',panel_g:100,values:{calories:143,protein:12.6},
  extended:{sodium:{value:142,status:'quantified',unit:'mg'}}};
 const a=contentPinnedPanel({...init,grams:10});
 const b=contentPinnedPanel({...init,grams:400,values:{protein:12.6,calories:143},
  extended:{sodium:{unit:'mg',status:'quantified',value:142}}});
 assert.equal(a.revision,b.revision);
 assert.equal('grams' in a,false);
 assert.notEqual(a.revision,contentPinnedPanel({...init,extended:{}}).revision);
 assert.notEqual(a.revision,contentPinnedPanel({...init,values:{calories:142,protein:12.6}}).revision);
 assert.notEqual(a.revision,contentPinnedPanel({...init,panel_g:28}).revision);
});
