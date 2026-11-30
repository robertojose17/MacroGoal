import { weightFromKg, weightUnit } from '@/utils/weightUnits';
import type { Database, Json } from '@/lib/supabase/types';
import { jsonRecord } from './jsonValue';
import { supabase, SUPABASE_PROJECT_URL, supabasePublicKey } from '@/lib/supabase/client';
import { toLocalDateString } from '@/utils/dateUtils';

export interface Tracker {
  id: string;
  user_id: string;
  name: string;
  emoji: string | null;
  tracker_type: 'binary' | 'count' | 'numeric' | 'duration';
  unit: string | null;
  goal_value: number | null;
  frequency: 'daily' | 'weekly';
  is_default: boolean;
  sort_order: number;
  created_at: string;
  translations?: { [key: string]: Json | undefined };
}

function trackerFromRow(row: Database['public']['Tables']['trackers']['Row']): Tracker {
  const type = row.tracker_type, frequency = row.frequency;
  if (type !== 'binary' && type !== 'count' && type !== 'numeric' && type !== 'duration') throw new Error('invalid_tracker_type');
  if (frequency !== 'daily' && frequency !== 'weekly') throw new Error('invalid_tracker_frequency');
  return { ...row, tracker_type: type, frequency, translations: jsonRecord(row.translations) };
}

export interface TrackerEntry {
  id: string;
  tracker_id: string;
  user_id: string;
  date: string;
  value: number;
  notes: string | null;
  created_at: string;
}

export interface TrackerStats {
  current_streak: number;
  best_streak: number;
  completion_rate: number;
  days_tracked: number;
  days_goal_met: number;
  this_week_count: number;
  last_week_count: number;
  total_entries: number;
  avg_value: number | null;
  status: 'on_track' | 'improving' | 'behind' | 'no_data' | 'off_track';
}

async function getCurrentUserId(): Promise<string> {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) throw new Error('Not authenticated');
  return user.id;
}

export async function listTrackers(): Promise<Tracker[]> {
  console.log('[TrackersApi] listTrackers()');
  const userId = await getCurrentUserId();

  const { data, error } = await supabase
    .from('trackers')
    .select('*')
    .eq('user_id', userId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });

  if (error) {
    console.error('[TrackersApi] listTrackers error:', error.message);
    throw new Error(error.message);
  }

  const trackers = data ?? [];

  // Seed default trackers if none exist
  if (trackers.length === 0) {
    console.log('[TrackersApi] No trackers found, seeding defaults');
    const defaults = [
      { user_id: userId, name: 'weight', emoji: '⚖️', tracker_type: 'numeric', unit: 'lb', goal_value: null, frequency: 'daily', is_default: true, sort_order: 0 },
      { user_id: userId, name: 'steps',  emoji: '👟', tracker_type: 'numeric', unit: 'steps', goal_value: 10000, frequency: 'daily', is_default: true, sort_order: 1 },
      { user_id: userId, name: 'gym',    emoji: '🏋️', tracker_type: 'binary',  unit: null, goal_value: null, frequency: 'daily', is_default: true, sort_order: 2 },
    ];
    const { data: created, error: createError } = await supabase
      .from('trackers')
      .insert(defaults)
      .select();
    if (createError) {
      console.error('[TrackersApi] Seed error:', createError.message);
      throw new Error(createError.message);
    }
    console.log('[TrackersApi] Seeded', created?.length, 'default trackers');
    return (created ?? []).map(trackerFromRow);
  }

  // Reading a tracker must not relabel historical measurements or change its unit.
  console.log('[TrackersApi] Loaded', trackers.length, 'trackers');
  return trackers.map(trackerFromRow);
}

export async function createTracker(data: Partial<Tracker>): Promise<Tracker> {
  console.log('[TrackersApi] createTracker()', data);
  const userId = await getCurrentUserId();
  const name = data.name, type = data.tracker_type;
  if (typeof name !== 'string' || !name.trim() || !type || !['binary', 'count', 'numeric', 'duration'].includes(type)) throw new Error('Tracker name and type are required');

  const { data: result, error } = await supabase
    .from('trackers')
    .insert({ ...data, name, tracker_type: type, translations: data.translations === undefined ? undefined : jsonRecord(data.translations), user_id: userId })
    .select()
    .single();

  if (error) {
    console.error('[TrackersApi] createTracker error:', error.message);
    throw new Error(error.message);
  }
  console.log('[TrackersApi] Created tracker:', result.id);
  return trackerFromRow(result);
}

export async function updateTracker(id: string, data: Partial<Tracker>): Promise<Tracker> {
  console.log('[TrackersApi] updateTracker()', id);
  const userId = await getCurrentUserId();

  const { data: result, error } = await supabase
    .from('trackers')
    .update(data)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .single();

  if (error) {
    console.error('[TrackersApi] updateTracker error:', error.message);
    throw new Error(error.message);
  }
  return trackerFromRow(result);
}

export async function updateTrackerGoal(trackerId: string, goalValue: number | null): Promise<void> {
  console.log('[TrackersApi] updateTrackerGoal()', trackerId, goalValue);
  if (goalValue !== null && (!Number.isFinite(goalValue) || goalValue < 0)) throw new Error('Invalid tracker goal');
  const userId = await getCurrentUserId();
  const { error } = await supabase
    .from('trackers')
    .update({ goal_value: goalValue })
    .eq('id', trackerId).eq('user_id', userId);
  if (error) {
    console.error('[trackersApi] updateTrackerGoal error:', error);
    throw new Error(error.message);
  }
  console.log('[TrackersApi] updateTrackerGoal success for tracker:', trackerId);
}

export async function deleteTracker(id: string): Promise<void> {
  console.log('[TrackersApi] deleteTracker()', id);
  const userId = await getCurrentUserId();

  const { error } = await supabase
    .from('trackers')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);

  if (error) {
    console.error('[TrackersApi] deleteTracker error:', error.message);
    throw new Error(error.message);
  }
}

const stepsEntryColumns = 'id,user_id,date,steps,notes,created_at' as const;
type StepsDay = Pick<Database['public']['Tables']['check_ins']['Row'], 'id'|'user_id'|'date'|'steps'|'notes'|'created_at'>;

async function isOwnedStepsTracker(trackerId: string, owner: string) {
  const {data,error}=await supabase.from('trackers').select('name,is_default').eq('id',trackerId).eq('user_id',owner).single();
  if(error || !data) throw error ?? Error('tracker_not_found');
  return data.is_default && data.name.toLowerCase()==='steps';
}

function mapStepsEntry(row: StepsDay, trackerId: string, owner: string): TrackerEntry {
  if(row.user_id!==owner || row.steps===null) throw Error('checkin_scope_mismatch');
  return {id:row.id,tracker_id:trackerId,user_id:owner,date:row.date,value:row.steps,notes:row.notes,created_at:row.created_at??row.date};
}

function verifyStepTotal(value: number) {
  if(!Number.isSafeInteger(value) || value<0 || value>50000) throw Error('checkin_invalid_steps');
}

export async function listEntries(trackerId: string, limit = 90): Promise<TrackerEntry[]> {
  console.log('[TrackersApi] listEntries()', trackerId);
  const userId = await getCurrentUserId();

  if(await isOwnedStepsTracker(trackerId,userId)) {
    const {data,error}=await supabase.from('check_ins').select(stepsEntryColumns).eq('user_id',userId)
      .not('steps','is',null).order('date',{ascending:false}).limit(limit);
    if(error) throw error;
    return (data??[]).map(row=>mapStepsEntry(row,trackerId,userId));
  }

  const { data, error } = await supabase
    .from('tracker_entries')
    .select('*')
    .eq('tracker_id', trackerId)
    .eq('user_id', userId)
    .order('date', { ascending: false })
    .limit(limit);

  if (error) {
    console.error('[TrackersApi] listEntries error:', error.message);
    throw new Error(error.message);
  }
  return data ?? [];
}

export async function logEntry(
  trackerId: string,
  date: string,
  value: number,
  notes?: string,
): Promise<TrackerEntry> {
  console.log('[TrackersApi] logEntry()', trackerId, date, value);
  const userId = await getCurrentUserId();

  if(await isOwnedStepsTracker(trackerId,userId)) {
    verifyStepTotal(value);
    const {data,error}=await supabase.from('check_ins')
      .upsert({user_id:userId,date,steps:value,...(notes===undefined?{}:{notes}),updated_at:new Date().toISOString()},
        {onConflict:'user_id,date',defaultToNull:false}).select(stepsEntryColumns).single();
    if(error || !data || data.date!==date || data.steps!==value) throw error ?? Error('checkin_unconfirmed');
    return mapStepsEntry(data,trackerId,userId);
  }

  const { data, error } = await supabase
    .from('tracker_entries')
    .upsert(
      { tracker_id: trackerId, user_id: userId, date, value, notes: notes ?? null },
      { onConflict: 'tracker_id,date' }
    )
    .select()
    .single();

  if (error) {
    console.error('[TrackersApi] logEntry error:', error.message);
    throw new Error(error.message);
  }
  return data;
}

export async function updateEntry(
  trackerId: string,
  entryId: string,
  data: Partial<TrackerEntry>,
): Promise<TrackerEntry> {
  console.log('[TrackersApi] updateEntry()', entryId);
  const userId = await getCurrentUserId();

  if(await isOwnedStepsTracker(trackerId,userId)) {
    if(data.value!==undefined) verifyStepTotal(data.value);
    const {data:row,error}=await supabase.from('check_ins')
      .update({steps:data.value,notes:data.notes,updated_at:new Date().toISOString()}).eq('id',entryId)
      .eq('user_id',userId).not('steps','is',null).select(stepsEntryColumns).single();
    if(error || !row) throw error ?? Error('checkin_unconfirmed');
    return mapStepsEntry(row,trackerId,userId);
  }

  const { data: result, error } = await supabase
    .from('tracker_entries')
    .update({ value: data.value, notes: data.notes })
    .eq('id', entryId)
    .eq('user_id', userId)
    .select()
    .single();

  if (error) {
    console.error('[TrackersApi] updateEntry error:', error.message);
    throw new Error(error.message);
  }
  return result;
}

export async function deleteEntry(
  trackerId: string,
  entryId: string,
  opts?: { syncCheckIns?: boolean; date?: string },
): Promise<void> {
  console.log('[TrackersApi] deleteEntry()', entryId, opts);
  const userId = await getCurrentUserId();

  if(await isOwnedStepsTracker(trackerId,userId)) {
    const {data,error}=await supabase.from('check_ins').update({steps:null,updated_at:new Date().toISOString()})
      .eq('id',entryId).eq('user_id',userId).not('steps','is',null).select('id,steps').single();
    if(error || data?.id!==entryId || data.steps!==null) throw error ?? Error('checkin_unconfirmed');
    return;
  }

  const { error } = await supabase
    .from('tracker_entries')
    .delete()
    .eq('id', entryId)
    .eq('user_id', userId);

  if (error) {
    console.error('[TrackersApi] deleteEntry error:', error.message);
    throw new Error(error.message);
  }

  // Bidirectional sync: also null-out the weight column on the matching check_ins row.
  // check_ins has no 'type' column — weight rows are identified by weight IS NOT NULL.
  // We null the weight field rather than deleting the whole row (the row may have
  // other fields like steps that should be preserved).
  if (opts?.syncCheckIns && opts.date) {
    console.log('[TrackersApi] deleteEntry — nulling check_ins.weight for date:', opts.date);
    const { error: ciError } = await supabase
      .from('check_ins')
      .update({ weight: null })
      .eq('user_id', userId)
      .eq('date', opts.date);

    if (ciError) {
      // Non-fatal: log but don't throw — tracker_entries row is already gone
      console.warn('[TrackersApi] deleteEntry check_ins sync error:', ciError.message);
    } else {
      console.log('[TrackersApi] deleteEntry — check_ins.weight nulled for date:', opts.date);
    }
  }
}

/**
 * Backfill tracker_entries from check_ins for the weight tracker.
 *
 * Mirrors EXACTLY what ProgressCard.loadWeightCheckIns does:
 *   - Table: check_ins
 *   - Columns: date, weight
 *   - Filter: user_id, weight IS NOT NULL
 *   - Conversion: weight (kg) * 2.20462 → lbs  (ProgressCard always does this)
 *
 * The weight tracker unit is 'lb', so every entry is stored in lbs to match
 * the dots shown on the Weight Progress graph.
 */
export async function backfillWeightFromCheckIns(weightTrackerId: string): Promise<void> {
  console.log('[TrackersApi] backfillWeightFromCheckIns() trackerId:', weightTrackerId);
  const userId = await getCurrentUserId();
  const { data: tracker, error: trackerError } = await supabase.from('trackers')
    .select('unit').eq('id', weightTrackerId).eq('user_id', userId).single();
  if (trackerError || !tracker) throw new Error('Weight tracker unavailable');
  const storageUnit = weightUnit(tracker.unit);

  // Fetch ALL check_ins rows that have a weight value — no date range restriction,
  // so every dot on the graph gets a matching tracker_entries row.
  const { data: checkIns, error: ciError } = await supabase
    .from('check_ins')
    .select('date, weight')
    .eq('user_id', userId)
    .not('weight', 'is', null)
    .order('date', { ascending: false });

  if (ciError) {
    console.warn('[TrackersApi] backfillWeightFromCheckIns fetch error:', ciError.message);
    return;
  }

  if (!checkIns || checkIns.length === 0) {
    console.log('[TrackersApi] backfillWeightFromCheckIns — no weight check_ins to backfill');
    return;
  }

  console.log('[TrackersApi] backfillWeightFromCheckIns — found', checkIns.length, 'check_ins rows');

  // ProgressCard always converts kg → lbs with * 2.20462 — we do the same so
  // the value stored here matches the dot position on the graph exactly.
  const rows = checkIns.map((ci: { date: string; weight: number }) => {
    const valueLbs = weightFromKg(Number(ci.weight), storageUnit);
    return {
      tracker_id: weightTrackerId,
      user_id: userId,
      date: ci.date,
      value: Math.round(valueLbs * 10) / 10, // 1 decimal place, matches graph display
      notes: null,
    };
  });

  const { error: upsertError } = await supabase
    .from('tracker_entries')
    .upsert(rows, { onConflict: 'tracker_id,date', ignoreDuplicates: true });

  if (upsertError) {
    console.warn('[TrackersApi] backfillWeightFromCheckIns upsert error:', upsertError.message);
  } else {
    console.log('[TrackersApi] backfillWeightFromCheckIns — upserted', rows.length, 'rows (kg→lbs) successfully');
  }
}

export async function getStats(trackerId: string): Promise<TrackerStats> {
  console.log('[TrackersApi] getStats()', trackerId);
  const userId = await getCurrentUserId();

  const now = new Date();
  const thirtyDaysAgo = new Date(now);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const thirtyDaysAgoStr = toLocalDateString(thirtyDaysAgo);

  const [entriesResult, trackerResult] = await Promise.all([
    supabase
      .from('tracker_entries')
      .select('date, value, created_at')
      .eq('tracker_id', trackerId)
      .eq('user_id', userId)
      .gte('date', thirtyDaysAgoStr)
      .order('date', { ascending: false }),
    supabase
      .from('trackers')
      .select('goal_value')
      .eq('id', trackerId)
      .eq('user_id', userId)
      .single(),
  ]);

  if (entriesResult.error) {
    console.error('[TrackersApi] getStats entries error:', entriesResult.error.message);
    throw new Error(entriesResult.error.message);
  }

  const entries = entriesResult.data ?? [];
  const tracker = trackerResult.data;

  // All entry dates (for non-streak metrics — backdating still counts here)
  const entryDates = new Set(entries.map((e: { date: string }) => e.date));
  const daysTracked = entryDates.size;

  // ── Get streak from user_xp (single source of truth) ──
  let finalStreak = 0;
  let bestStreak = 0;

  try {
    const { data: userXpData } = await supabase
      .from('user_xp')
      .select('current_streak, longest_streak')
      .eq('user_id', userId)
      .maybeSingle();

    finalStreak = userXpData?.current_streak ?? 0;
    bestStreak = userXpData?.longest_streak ?? 0;
    console.log('[TrackersApi] streak from user_xp — current:', finalStreak, 'best:', bestStreak);
  } catch (e) {
    console.warn('[TrackersApi] user_xp streak read failed, using 0:', e);
  }

  // Days goal met
  let daysGoalMet = 0;
  const goalValue = tracker?.goal_value;
  if (goalValue != null) {
    daysGoalMet = entries.filter((e: { value: number }) => e.value >= goalValue).length;
  }

  // This week / last week
  const dayOfWeek = now.getDay();
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const thisMonday = new Date(now);
  thisMonday.setDate(now.getDate() + mondayOffset);
  thisMonday.setHours(0, 0, 0, 0);
  const lastMonday = new Date(thisMonday);
  lastMonday.setDate(thisMonday.getDate() - 7);
  const lastSunday = new Date(thisMonday);
  lastSunday.setDate(thisMonday.getDate() - 1);

  const thisMondayStr = toLocalDateString(thisMonday);
  const lastMondayStr = toLocalDateString(lastMonday);
  const lastSundayStr = toLocalDateString(lastSunday);

  const thisWeekCount = entries.filter((e: { date: string }) => e.date >= thisMondayStr).length;
  const lastWeekCount = entries.filter((e: { date: string }) => e.date >= lastMondayStr && e.date <= lastSundayStr).length;

  const avgValue = daysTracked > 0
    ? entries.reduce((sum: number, e: { value: number }) => sum + Number(e.value), 0) / daysTracked
    : null;

  let status: TrackerStats['status'] = 'no_data';
  if (daysTracked > 0) {
    status = finalStreak > 0 || thisWeekCount > 0 ? 'on_track' : 'off_track';
  }

  return {
    current_streak: finalStreak,
    best_streak: bestStreak,
    completion_rate: daysTracked / 30,
    days_tracked: daysTracked,
    days_goal_met: daysGoalMet,
    this_week_count: thisWeekCount,
    last_week_count: lastWeekCount,
    total_entries: daysTracked,
    avg_value: avgValue,
    status,
  };
}


