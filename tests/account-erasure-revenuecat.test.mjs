import test from 'node:test';
import assert from 'node:assert/strict';
import { revenueCatErasureIdentities, planRevenueCatErasure } from '../supabase/functions/revenuecat-webhook/erasurePolicy.ts';

const erased = '00000000-0000-4000-8000-aaaaaaaaaaaa';
const survivor = '00000000-0000-4000-8000-bbbbbbbbbbbb';
const alias = '$RCAnonymousID:erased-example';
const states = new Map([
  [erased, {kind:'erased'}], [alias, {kind:'erased'}], [survivor, {kind:'live',actor:survivor}],
]);
const event = (type, fields = {}) => ({event:{type,id:'fake-provider-receipt',...fields}});

test('mixed-owner TRANSFER without app_user_id queues only the surviving owner, never the erased payload', () => {
  const transfer = event('TRANSFER', {transferred_from:[erased.toUpperCase(), alias],transferred_to:[survivor]});
  assert.deepEqual(revenueCatErasureIdentities(transfer).all,[alias, erased, survivor].sort());
  const p = planRevenueCatErasure(transfer, states);
  assert.equal(p.action,'reconcile_transfer');
  assert.deepEqual(p.reconcile,[survivor]);
  assert.equal(p.allowUnfilteredPayload,false);
  assert.ok(!JSON.stringify(p).includes(erased));
  assert.ok(!JSON.stringify(p).includes(alias));
});
test('delayed renewal for deleted App User ID is not allowed to recreate any row', () => {
  assert.equal(planRevenueCatErasure(event('RENEWAL',{app_user_id:erased}), states).action,'omit_personal_event');
});
test('an erased alias embedded in otherwise-live renewal is caught', () => {
  const p=planRevenueCatErasure(event('RENEWAL',{app_user_id:survivor,aliases:[alias]}),states);
  assert.equal(p.action,'omit_personal_event');
  assert.deepEqual(p.reconcile,[survivor]);
  assert.equal(p.allowUnfilteredPayload,false);
});
test('ordinary live renewal still routes to billing without authorizing full payload storage', () => {
  assert.equal(planRevenueCatErasure(event('RENEWAL',{app_user_id:survivor}),states).action,'current_pipeline');
  assert.equal(planRevenueCatErasure(event('RENEWAL',{app_user_id:survivor}),states).allowUnfilteredPayload,false);
});
test('two live transfer sides are both reconciled against current provider state', () => {
  const next=new Map(states).set(erased,{kind:'live',actor:erased});
  const p=planRevenueCatErasure(event('TRANSFER',{transferred_from:[erased],transferred_to:[survivor]}),next);
  assert.deepEqual(p.reconcile,[erased,survivor]);
});
test('unknown transfer identifiers are retryable and do not leak the event', () => {
  const p=planRevenueCatErasure(event('TRANSFER',{transferred_from:[alias,'unknown-example'],transferred_to:[survivor]}),states);
  assert.equal(p.action,'unresolved');
  assert.deepEqual(p.reconcile,[survivor]);
  assert.equal(p.allowUnfilteredPayload,false);
});
test('same provider event retains the same dedup key and a new owner state is checked at apply time', () => {
  const renewal=event('RENEWAL',{app_user_id:survivor});
  const before=planRevenueCatErasure(renewal,states);
  const after=planRevenueCatErasure(renewal,new Map(states).set(survivor,{kind:'pending'}));
  assert.equal(before.receiptId,after.receiptId);
  assert.equal(before.action,'current_pipeline');
  assert.equal(after.action,'omit_personal_event');
});
test('malformed lists fail closed rather than ignoring possibly-erased identifiers', () => {
  assert.throws(()=>planRevenueCatErasure(event('TRANSFER',{transferred_from:erased,transferred_to:[survivor]}),states));
  assert.throws(()=>planRevenueCatErasure(event('RENEWAL',{app_user_id:survivor,aliases:[null]}),states));
});
