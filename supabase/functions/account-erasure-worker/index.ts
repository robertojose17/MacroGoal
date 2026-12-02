import { allowedActors, json, serviceClient } from '../_shared/erasureService.ts';
import { actorAllowed, uuid } from '../_shared/erasureIdentity.ts';
import { processJob, type Job, type StoredObject } from './workflow.ts';

async function equalSecret(a: string, b: string): Promise<boolean> {
  if (a.length > 256 || b.length < 32 || b.length > 256) return false;
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= x[i] ^ y[i];
  return difference === 0;
}

Deno.serve(async req => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!await equalSecret(req.headers.get('x-erasure-worker-secret') ?? '', Deno.env.get('ACCOUNT_ERASURE_WORKER_SECRET') ?? '')) {
    return json({ error: 'unauthorized' }, 401);
  }
  const allowed = allowedActors();
  if (allowed?.length === 0) return json({ status: 'off' });
  try {
    const db = serviceClient();
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const { data, error } = await db.rpc(name, args);
      if (error) throw new Error('Account deletion database request failed');
      return data;
    };
    const results = await rpc('account_erasure_claim_v1', { p_allowed: allowed });
    if (!Array.isArray(results) || !results.length) return json({ status: 'empty' });
    const job = results[0] as Job;
    const args = { p_request: job.request_id, p_lease: job.lease_id };
    const status = await processJob(job, {
      guard: async j => {
        if (!uuid(j.request_id) || !uuid(j.lease_id) || !actorAllowed(allowed, j.user_id)) throw new Error('Invalid claim');
        await rpc('account_erasure_guard_v1', args);
      },
      disableLogin: async id => {
        const { error } = await db.auth.admin.updateUserById(id, { ban_duration: '876000h' });
        if (error && error.code !== 'user_not_found') throw error;
      },
      inventory: async () => await rpc('account_erasure_objects_v1', args) as StoredObject[],
      remove: async (bucket, names) => {
        const { error } = await db.storage.from(bucket).remove(names);
        if (error) throw error;
      },
      cleanRows: async () => { await rpc('account_erasure_clean_v1', args); },
      deleteIdentity: async id => {
        const { error } = await db.auth.admin.deleteUser(id, false);
        if (error && error.code !== 'user_not_found') throw error;
      },
      finish: async (_job, outcome, failure = undefined) => {
        const result = await rpc('account_erasure_finish_v1', { ...args, p_result: outcome, p_failure: failure ?? null });
        if (result !== true) throw new Error('Worker lease lost');
      },
    });
    return json({ status }, status === 'retry' ? 503 : 200);
  } catch {
    return json({ error: 'worker_retry' }, 503);
  }
});
