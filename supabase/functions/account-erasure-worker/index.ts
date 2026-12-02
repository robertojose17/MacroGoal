import { allowedActors, json, serviceClient } from '../_shared/erasureService.ts';
import { actorAllowed, uuid } from '../_shared/erasureIdentity.ts';
import { readV2Active } from '../sync-subscription/v2-positive.ts';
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
    try {
      if (Deno.env.get('ACCOUNT_ERASURE_ENABLE_BILLING_RECONCILE') === 'true') {
        const allowedBilling = allowed === null ? null : (Deno.env.get('ACCOUNT_ERASURE_QA_RECONCILE_ACTORS') ?? '')
          .split(',').map(value => value.trim().toLowerCase()).filter(uuid);
        const claimed = await rpc('account_erasure_billing_claim_v1', { p_allowed: allowedBilling });
        const task = Array.isArray(claimed) ? claimed[0] : null;
        if (task && uuid(task.owner_id) && actorAllowed(allowedBilling, task.owner_id) &&
            uuid(task.lease_id) && /^[0-9a-f]{64}$/.test(task.provider_key)) {
          const observedAt = new Date().toISOString();
          // Sandbox evidence may write only a separately allowlisted synthetic
          // account in QA. Live reconciliations always use production evidence.
          const environment = allowed !== null && Deno.env.get('ACCOUNT_ERASURE_QA_ALLOW_SANDBOX_ENTITLEMENT') === 'true'
            ? 'SANDBOX' : 'PRODUCTION';
          const active = await readV2Active(task.owner_id, Deno.env.get('REVENUECAT_API_KEY_V2') ?? '',fetch,Date.now,environment);
          await rpc('account_erasure_billing_apply_v1', {
            p_key:task.provider_key,p_owner:task.owner_id,p_lease:task.lease_id,
            p_expected_updated_at:task.updated_at,p_active:active,p_observed_at:observedAt,
          });
        }
      }
    } catch {
      console.error('[account-erasure-worker] Billing reconciliation will retry');
    }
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
