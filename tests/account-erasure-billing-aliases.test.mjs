import test from 'node:test';
import assert from 'node:assert/strict';
import {readVerifiedBillingAliases} from '../supabase/functions/account-erasure/verifiedBillingAliases.ts';

const actor='00000000-0000-4000-8000-aaaaaaaaaaaa';
const other='00000000-0000-4000-8000-bbbbbbbbbbbb';
const alias='$RCAnonymousID:synthetic-a';
const route='/v2/projects/proj0d801cfa/customers/'+actor+'/aliases';
const page=(items,next_page=null)=>Response.json({object:'list',items:items.map(id=>({object:'customer.alias',id})),next_page});
test('only scoped, fully paginated provider aliases are accepted',async()=>{
  const calls=[];
  const result=await readVerifiedBillingAliases(actor,'fake-key',async(url,options)=>{
    assert.equal(url.origin,'https://api.revenuecat.com');
    assert.equal(url.pathname,route);
    assert.equal(options.redirect,'error');
    calls.push(url.href);
    return calls.length===1?page([actor],route+'?starting_after=cursor'):page([alias]);
  });
  assert.deepEqual(result,[alias]);assert.equal(calls.length,2);
});
test('shared identities, another route, and unavailable provider never retire aliases',async()=>{
  await assert.rejects(readVerifiedBillingAliases(actor,'fake-key',async()=>page([other,alias])),/shared/);
  await assert.rejects(readVerifiedBillingAliases(actor,'fake-key',async()=>page([alias],'https://example.invalid'+route)),/scope/);
  await assert.rejects(readVerifiedBillingAliases(actor,'fake-key',async()=>new Response(null,{status:503})),/unavailable/);
});
