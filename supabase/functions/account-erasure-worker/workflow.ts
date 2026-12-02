export type Job = { request_id: string; user_id: string; lease_id: string; locked: boolean };
export type StoredObject = { bucket: string; name: string };
type Dependencies = {
  guard(job: Job): Promise<void>;
  disableLogin(user: string): Promise<void>;
  inventory(job: Job): Promise<StoredObject[]>;
  remove(bucket: string, names: string[]): Promise<void>;
  cleanRows(job: Job): Promise<void>;
  deleteIdentity(user: string): Promise<void>;
  finish(job: Job, outcome: 'locked' | 'continue' | 'complete' | 'retry', failure?: string): Promise<void>;
};

function safeObject(row: StoredObject): boolean {
  return /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(row.bucket) &&
    typeof row.name === 'string' && row.name.length <= 1024 &&
    row.name.split('/').every(segment => segment && segment !== '.' && segment !== '..' && !/[\\\x00-\x1f]/.test(segment));
}
export async function processJob(job: Job, deps: Dependencies) {
  let stage = 'scope';
  try {
    await deps.guard(job);
    if (!job.locked) {
      stage = 'lock';
      await deps.disableLogin(job.user_id);
      await deps.finish(job, 'locked');
      return 'locked';
    }

    stage = 'storage_inventory';
    const batch = await deps.inventory(job);
    if (!batch.every(safeObject)) throw new Error('Unrecognized storage object');
    const grouped = new Map<string, Set<string>>();
    for (const object of batch) {
      if (!grouped.has(object.bucket)) grouped.set(object.bucket, new Set());
      grouped.get(object.bucket)!.add(object.name);
    }

    if (grouped.size) {
      stage = 'storage_remove';
      for (const [bucket, names] of grouped) await deps.remove(bucket, [...names]);
      await deps.finish(job, 'continue');
      return 'continue';
    }

    stage = 'personal_data';
    await deps.cleanRows(job);
    stage = 'auth_delete';
    await deps.deleteIdentity(job.user_id);
    stage = 'verification';
    await deps.finish(job, 'complete');
    return 'complete';
  } catch {
    // Never put email, object paths, tokens, or upstream response bodies in queue logs.
    await deps.finish(job, 'retry', stage);
    return 'retry';
  }
}
