import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {preflight,repoProfileStatus,requiredFlags,productionHost} from '../scripts/check-reviewed-ios-profile.mjs';
const eas=JSON.parse(readFileSync(new URL('../eas.json',import.meta.url),'utf8'));
const flags=Object.fromEntries(requiredFlags.map(k=>[k,'true']));
const prod={...flags,EXPO_PUBLIC_SUPABASE_URL:'https://'+productionHost};
test('bare internal profiles do not certify reviewed flows and production source cannot certify remote values',()=>{
 for(const profile of ['development','preview'])
  assert.deepEqual(repoProfileStatus(eas,profile),requiredFlags);
 const result=preflight({eas,profile:'production'});
 assert.deepEqual(result.repoMissing,[]);
 assert.equal(result.configOnlyPassed,false);
 assert.equal(result.readyForBuild,false);
});
test('resolved false, boolean true and a different or embellished URL each fail the config gate',()=>{
 for(const values of [{...prod,[requiredFlags[0]]:false},{...prod,[requiredFlags[0]]:true},
                       {...prod,EXPO_PUBLIC_SUPABASE_URL:'https://sandbox.supabase.co'},
                       {...prod,EXPO_PUBLIC_SUPABASE_URL:prod.EXPO_PUBLIC_SUPABASE_URL+'/extra'}])
  assert.equal(preflight({eas,profile:'production',resolved:values}).configOnlyPassed,false);
 const result=preflight({eas,profile:'production',resolved:prod});
 assert.equal(result.configOnlyPassed,true);
 assert.equal(result.readyForBuild,false);
 assert.equal(result.deploymentVerified,false);
 assert.equal(result.deviceVerified,false);
});
test('rejects unrecognized profiles and inherited cycles; honors iOS env overrides',()=>{
 const config={build:{base:{env:flags},internal:{extends:'base',distribution:'internal',ios:{env:{[requiredFlags[0]]:'false'}}},
   cycle:{extends:'cycle'}}};
 assert.deepEqual(repoProfileStatus(config,'internal'),[requiredFlags[0]]);
 assert.throws(()=>repoProfileStatus(config,'cycle'),/Cyclic/);
 assert.throws(()=>repoProfileStatus(config,'unknown'),/Unknown/);
});
