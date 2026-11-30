import type {supabase} from '@/lib/supabase/client';

type Database = typeof supabase;
export type DashboardCheckIn = { id: string; user_id: string; date: string; weight: number | null; went_to_gym: boolean | null; steps: number | null };
export type DashboardCheckInChange = {kind: 'weight'; kg: number} | {kind: 'gym'} | {kind: 'steps'; total: number};
const columns = 'id,user_id,date,weight,went_to_gym,steps' as const;

function scope(row: DashboardCheckIn, owner: string, date: string): DashboardCheckIn {
  if (!row.id || row.user_id !== owner || row.date !== date) throw Error('checkin_scope_mismatch');
  return row;
}

export async function readDashboardCheckIn(db: Database, owner: string, date: string) {
  const {data,error} = await db.from('check_ins').select(columns).eq('user_id',owner).eq('date',date).maybeSingle();
  if (error) throw error;
  return data ? scope(data,owner,date) : null;
}

export async function saveDashboardCheckIn(db: Database, owner: string, date: string, change: DashboardCheckInChange) {
  const {data:auth,error:authError} = await db.auth.getUser();
  if (authError || auth.user?.id !== owner) throw Error('checkin_account_changed');
  if (change.kind === 'weight' && (!Number.isFinite(change.kg) || change.kg <= 0)) throw Error('checkin_invalid_weight');
  if (change.kind === 'steps' && (!Number.isSafeInteger(change.total) || change.total < 0 || change.total > 50000)) throw Error('checkin_invalid_steps');
  // A single field-specific upsert preserves gym/weight/steps/notes on the same day.
  const patch = change.kind === 'weight' ? {weight:change.kg} : change.kind === 'gym' ? {went_to_gym:true} : {steps:change.total};
  const {data,error} = await db.from('check_ins')
    .upsert({user_id:owner,date,updated_at:new Date().toISOString(),...patch},{onConflict:'user_id,date',defaultToNull:false})
    .select(columns).single();
  if (error || !data) throw error ?? Error('checkin_unconfirmed');
  const saved = scope(data,owner,date);
  if (change.kind === 'weight' ? Number(saved.weight) !== change.kg : change.kind === 'gym' ? saved.went_to_gym !== true : saved.steps !== change.total)
    throw Error('checkin_unconfirmed');
  return saved;
}

/** Needed by installed versions and Tracker History. Never reads or decides Dashboard state. */
export async function mirrorDashboardCheckIn(db: Database, owner: string, trackerId: string, date: string, value: number) {
  const {error} = await db.from('tracker_entries')
    .upsert({tracker_id:trackerId,user_id:owner,date,value},{onConflict:'tracker_id,date',defaultToNull:false});
  if (error) throw error;
}


export function verifiedDeviceStepTotal(result: { available: boolean; permission: string; steps: number | null; error?: string | null } | undefined) {
  if (!result?.available || result.permission !== 'granted' || result.error) return null;
  const steps=result.steps;
  // Apple Health can return a zero-like result for no readable samples.
  return steps!==null && Number.isSafeInteger(steps) && steps>0 && steps<=50000 ? steps : null;
}
