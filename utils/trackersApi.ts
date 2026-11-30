import { weightFromKg, weightToKg, weightUnit } from '@/utils/weightUnits';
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

const entryColumns = 'id,user_id,date,weight,went_to_gym,steps,notes,created_at' as const;
type CheckInDay = Pick<Database['public']['Tables']['check_ins']['Row'], 'id'|'user_id'|'date'|'weight'|'went_to_gym'|'steps'|'notes'|'created_at'>;
export type CheckInMetric = 'weight'|'gym'|'steps';
type MetricField = 'weight'|'went_to_gym'|'steps';

async function ownedMetric(trackerId: string, owner: string) {
  const {data,error}=await supabase.from('trackers').select('name,is_default,unit,goal_value')
    .eq('id',trackerId).eq('user_id',owner).single();
  if(error || !data) throw error ?? Error('tracker_not_found');
  const kind = data.name.toLowerCase();
  if (!data.is_default || (kind !== 'weight' && kind !== 'gym' && kind !== 'steps')) throw Error('tracker_not_supported');
  const field: MetricField = kind === 'gym' ? 'went_to_gym' : kind;
  return {...data, kind:kind as CheckInMetric, field};
}
type Metric = Awaited<ReturnType<typeof ownedMetric>>;

function mapEntry(row: CheckInDay, trackerId: string, owner: string, metric: Metric): TrackerEntry {
  const stored = row[metric.field];
  if (!row.id || row.user_id!==owner || stored===null) throw Error('checkin_scope_mismatch');
  const value = metric.kind==='gym' ? Number(stored) : metric.kind==='weight'
    ? weightFromKg(Number(stored),weightUnit(metric.unit)) : Number(stored);
  return {id:row.id,tracker_id:trackerId,user_id:owner,date:row.date,value,notes:row.notes,created_at:row.created_at??row.date};
}

function metricPatch(metric: Metric, value: number): Partial<Pick<CheckInDay, MetricField>> {
  if (metric.kind==='gym') {
    if(value!==0 && value!==1) throw Error('checkin_invalid_gym');
    return {went_to_gym:value===1};
  }
  if (metric.kind==='steps') {
    if(!Number.isSafeInteger(value) || value<0 || value>50000) throw Error('checkin_invalid_steps');
    return {steps:value};
  }
  const kg = weightToKg(value,weightUnit(metric.unit));
  if(!Number.isFinite(kg) || kg<=0) throw Error('checkin_invalid_weight');
  return {weight:kg};
}

async function readEntries(owner:string, trackerId:string, metric:Metric, limit:number, since?:string) {
  const query = supabase.from('check_ins').select(entryColumns).eq('user_id',owner);
  if(metric.kind==='gym') query.eq('went_to_gym',true); // Default false is not a recorded workout.
  else if(metric.kind==='weight') query.gt('weight',0);
  else query.not('steps','is',null); // A stored zero is a valid check-in.
  if(since) query.gte('date',since);
  const {data,error}=await query.order('date',{ascending:false}).limit(limit);
  if(error) throw error;
  return (data??[]).map(row=>mapEntry(row,trackerId,owner,metric));
}

export async function listEntries(trackerId: string, limit = 90): Promise<TrackerEntry[]> {
  const owner = await getCurrentUserId();
  return readEntries(owner,trackerId,await ownedMetric(trackerId,owner),limit);
}

export async function logEntry(trackerId: string, date: string, value: number, notes?: string): Promise<TrackerEntry> {
  const owner = await getCurrentUserId();
  const metric = await ownedMetric(trackerId,owner);
  const patch = metricPatch(metric,value);
  const {data,error}=await supabase.from('check_ins')
    .upsert({user_id:owner,date,...patch,...(notes===undefined?{}:{notes}),updated_at:new Date().toISOString()},
      {onConflict:'user_id,date',defaultToNull:false}).select(entryColumns).single();
  if(error || !data || data.date!==date || data[metric.field]!==patch[metric.field]) throw error ?? Error('checkin_unconfirmed');
  return mapEntry(data,trackerId,owner,metric);
}

export async function updateEntry(trackerId: string, entryId: string, data: Partial<TrackerEntry>): Promise<TrackerEntry> {
  const owner = await getCurrentUserId();
  const metric = await ownedMetric(trackerId,owner);
  const patch:Partial<Pick<CheckInDay, MetricField>> = data.value===undefined?{}:metricPatch(metric,data.value);
  const query=supabase.from('check_ins')
    .update({...patch,...(data.notes===undefined?{}:{notes:data.notes}),updated_at:new Date().toISOString()})
    .eq('id',entryId).eq('user_id',owner);
  if(data.date) query.eq('date',data.date);
  if(metric.kind==='gym') query.eq('went_to_gym',true);
  else query.not(metric.field,'is',null);
  const {data:row,error}=await query.select(entryColumns).single();
  if(error || !row || row.id!==entryId || (data.date && row.date!==data.date)
    || (data.value!==undefined && row[metric.field]!==patch[metric.field])) throw error ?? Error('checkin_unconfirmed');
  return mapEntry(row,trackerId,owner,metric);
}

export async function deleteEntry(trackerId: string, entryId: string, expectedDate: string): Promise<void> {
  const owner = await getCurrentUserId();
  const metric = await ownedMetric(trackerId,owner);
  const patch = metric.kind==='gym' ? {went_to_gym:false} : metric.kind==='steps' ? {steps:null} : {weight:null};
  const query=supabase.from('check_ins').update({...patch,updated_at:new Date().toISOString()})
    .eq('id',entryId).eq('user_id',owner).eq('date',expectedDate);
  if(metric.kind==='gym') query.eq('went_to_gym',true);
  else query.not(metric.field,'is',null);
  const {data,error}=await query.select(entryColumns).single();
  if(error || !data || data.id!==entryId || data.user_id!==owner || data.date!==expectedDate
    || data[metric.field]!==patch[metric.field]) throw error ?? Error('checkin_unconfirmed');
}

export async function moveCheckInMetric(owner:string, id:string, oldDate:string, newDate:string, kind:CheckInMetric, value?:number) {
  const {data:auth,error:authError}=await supabase.auth.getUser();
  if(authError || auth.user?.id!==owner) throw Error('checkin_account_changed');
  const {data,error}=await supabase.rpc('move_checkin_metric_v1',{
    p_owner:owner,p_id:id,p_from:oldDate,p_to:newDate,p_kind:kind,...(value===undefined?{}:{p_value:value})
  });
  if(error?.code==='23505') throw Error('checkin_date_conflict');
  if(error || !data) throw error ?? Error('checkin_unconfirmed');
  return data;
}

export async function getStats(trackerId: string): Promise<TrackerStats> {
  const userId = await getCurrentUserId();
  const now = new Date();
  const thirtyDaysAgo = new Date(now);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const tracker = await ownedMetric(trackerId,userId);
  const entries = await readEntries(userId,trackerId,tracker,500,toLocalDateString(thirtyDaysAgo));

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


