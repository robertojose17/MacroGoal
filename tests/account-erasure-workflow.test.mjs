import assert from 'node:assert/strict';
import test from 'node:test';
import { processJob } from '../supabase/functions/account-erasure-worker/workflow.ts';
import { requestAccountErasure } from '../lib/supabase/accountErasure.ts';

const id = '00000000-0000-4000-8000-000000000001';
const job = { request_id: id, user_id: id, lease_id: id, locked: true };
function fake(overrides = {}, inputs = job) {
  const calls = [];
  const d = {
    guard: async () => calls.push('guard'),
    disableLogin: async () => calls.push('lock'),
    inventory: async () => (calls.push('inventory'), []),
    remove: async (b, n) => calls.push(['remove', b, n]),
    cleanRows: async () => calls.push('rows'),
    deleteIdentity: async () => calls.push('auth'),
    finish: async (_, s, f) => calls.push(f ? [s, f] : s),
    ...overrides,
  };
  return { calls, run: () => processJob(inputs, d) };
}

test('a queued request first disables sign-in; no data is purged in that pass', async () => {
  const f = fake({}, { ...job, locked: false });
  assert.equal(await f.run(), 'locked');
  assert.deepEqual(f.calls, ['guard', 'lock', 'locked']);
});
test('storage batches drain and are re-inventoried before rows or identity', async () => {
  const object = { bucket:'check-in-photos',name:`${id}/fake.jpg` };
  const f = fake({ inventory: async () => [object, object] });
  assert.equal(await f.run(), 'continue');
  assert.deepEqual(f.calls, ['guard', ['remove', object.bucket, [object.name]], 'continue']);
});
test('cleanup and Auth run in order; verified status is the last operation', async () => {
  const f = fake();
  assert.equal(await f.run(), 'complete');
  assert.deepEqual(f.calls, ['guard', 'inventory', 'rows', 'auth', 'complete']);
});
test('uncertain cleanup or out-of-scope account runs no destructive steps after the failure', async () => {
  for (const [method, reason, calls] of [
    ['guard', 'scope', []],
    ['inventory', 'storage_inventory', ['guard']],
    ['cleanRows', 'personal_data', ['guard', 'inventory']],
    ['deleteIdentity', 'auth_delete', ['guard', 'inventory', 'rows']],
  ]) {
    const f = fake({ [method]: async () => { throw Error('internal private detail'); } });
    assert.equal(await f.run(), 'retry');
    assert.deepEqual(f.calls, [...calls, ['retry', reason]]);
  }
});
test('Storage rejection or unsafe object name neither affects the second account nor proceeds to Auth', async () => {
  const bad = fake({ inventory: async () => [{bucket:'progress-photos', name:'one/../two'}] });
  assert.equal(await bad.run(), 'retry');
  assert.deepEqual(bad.calls,['guard',['retry','storage_inventory']]);
  const fail = fake({ inventory: async () => [{bucket:'progress-photos',name:'one/fake.jpg'}], remove: async () => { throw Error(); } });
  assert.equal(await fail.run(), 'retry');
  assert.deepEqual(fail.calls,['guard',['retry','storage_remove']]);
});
test('the client accepts only a real server receipt, not a truthy response or error', async () => {
  for (const r of [
    {data:{status:'accepted',request_id:id},error:Error()},
    {data:{status:'accepted',request_id:'bad-id'},error:null},
    {data:{status:'complete',request_id:id},error:null},
    {data:{success:true},error:null},
  ]) await assert.rejects(requestAccountErasure(async () => r));
  assert.equal(await requestAccountErasure(async () => ({data:{status:'accepted',request_id:id},error:null})),id);
});

const { createErasureHandler } = await import('../supabase/functions/account-erasure/handler.ts');

test('HTTP intake only enqueues the token owner, ignoring a different id in body/query', async () => {
  const other = id.replace(/1$/, '2');
  const calls = [];
  const handler = createErasureHandler({
    getUser: async token => token === 'valid' ? { id, is_anonymous: false } : null,
    allowed: () => [id],
    enqueue: async actor => { calls.push(actor); return id; },
  });
  const req = new Request('https://example.invalid/delete?user_id='+other,{
    method:'POST',headers:{Authorization:'Bearer valid'},body:JSON.stringify({user_id:other}),
  });
  const res = await handler(req);
  assert.equal(res.status,202);
  assert.deepEqual(await res.json(),{status:'accepted',request_id:id});
  assert.deepEqual(calls,[id]);
});

test('HTTP preflights do not enqueue and an anonymous, unverified, or out-of-scope actor fails closed', async () => {
  for (const [user, allowed, expected] of [
    [null, null, 401],
    [{id,is_anonymous:true}, null, 401],
    [{id}, null, 401],
    [{id,is_anonymous:false}, [], 503],
  ]) {
    const handler = createErasureHandler({
      getUser: async () => user,
      allowed: () => allowed,
      enqueue: async () => assert.fail('unauthorized enqueue'),
    });
    const url = 'https://example.invalid/delete';
    assert.equal((await handler(new Request(url,{method:'OPTIONS'}))).status,204);
    assert.equal((await handler(new Request(url,{method:'POST'}))).status,401);
    assert.equal((await handler(new Request(url,{method:'POST',headers:{Authorization:'Bearer random'}}))).status,expected);
  }
});
