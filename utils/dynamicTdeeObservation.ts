/** Production observation transport. Never a prescription or legacy fallback. */
export const observationRolloutEnabled = () => process.env.EXPO_PUBLIC_TDEE_MODE === 'observation-v1';
export type ObservationSession = { access_token: string; user: { id: string } };
export type ObservationKind = 'program' | 'progress';
export type DailyBurnNeeds =
  | {kind:'diary'; dates:string[]; action:'complete'|'review'}
  | {kind:'weigh_in'; minimumNewDates:number; minimumExtraSpanDays:number; distributed:boolean};
export type DailyBurnProgress = {weightDays:number; spanDays:number|null; diary:{loggedDays:number; days:number}|null};
export interface ObservationEstimate {
  version: 'observed-v1'; observationOnly: true; observationVersion: 'observation-v1';
  status: 'estimated' | 'collecting' | 'paused' | 'stale' | 'unavailable';
  reason: string; kcalPerDay: number | null; asOf: string | null;
  weightTrendKgPerWeek: number | null;
  confidence: 'low' | null; loggingCompleteness: 'unverified';
  dataNeeds?: DailyBurnNeeds;
  trackingProgress?: DailyBurnProgress;
  coverage: {
    start: string; end: string; days: number; loggedDays: number; weightDays: number;
    sensitivityKcal: { low: number; high: number };
  } | null;
}
export interface ObservationProgram {
  version: 'dynamic-program-v1'; observationOnly: true; observationVersion: 'observation-v1';
  premium: boolean; enabled: boolean; reviewDay: number; today: string; nextReviewDate: string;
  reviewDue: false; proposal: null; reviewPeriod: null; reason: string;
  estimate: ObservationEstimate | null;
  accessValidUntil?: number;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
export function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw Error('invalid_observation');
  return value;
}
export function nullableNumber(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('invalid_observation');
  return value;
}
function date(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value + 'T12:00:00Z')) || new Date(value + 'T12:00:00Z').toISOString().slice(0,10) !== value) throw Error('invalid_observation');
  return value;
}
// Optional with mixed server versions. Malformed guidance must not hide a valid estimate.
function parseBurnNeeds(value:unknown,reason:string,asOf:string|null,today:string):DailyBurnNeeds|undefined{
  if(!isRecord(value))return;
  if(value.kind==='diary' && asOf && (reason==='missing_intake'&&value.action==='complete'||reason==='possible_partial_logging'&&value.action==='review') && Array.isArray(value.dates) && value.dates.length>0 && value.dates.length<=28){
    try {
      const dates=value.dates.map(date);
      if(dates.every((day,i)=>day<asOf && Date.parse(today)-Date.parse(day)<=29*86400000 && (!i||day>dates[i-1])))return {kind:'diary',action:value.action as 'complete'|'review',dates};
    }catch{/* omit unverified help */}
  }
  if(value.kind==='weigh_in'&&['insufficient_weights','insufficient_history','stale_weight'].includes(reason)&&
    typeof value.minimumNewDates==='number'&&Number.isInteger(value.minimumNewDates)&&value.minimumNewDates>=1&&value.minimumNewDates<=10&&
    typeof value.minimumExtraSpanDays==='number'&&Number.isInteger(value.minimumExtraSpanDays)&&value.minimumExtraSpanDays>=0&&value.minimumExtraSpanDays<=21&&typeof value.distributed==='boolean')
    return {kind:'weigh_in',minimumNewDates:value.minimumNewDates,minimumExtraSpanDays:value.minimumExtraSpanDays,distributed:value.distributed};
}
// The estimator already reports these counters. Zeroed error responses and
// pre-diary exits are not evidence of zero food logs.
function parseBurnProgress(e:Record<string,unknown>,asOf:string|null,today:string,reason:string):DailyBurnProgress|undefined {
 const count=(value:unknown,max:number):value is number=>typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=max;
 if(!['ready','insufficient_weights','insufficient_history','stale_weight','missing_intake','possible_partial_logging','unstable_weight','implausible_estimate'].includes(reason)||
    !count(e.weightDays,29)||!count(e.windowDays,28))return;
 if((e.weightDays===0)!==(asOf===null) || (asOf&&(asOf>=today||Date.parse(today)-Date.parse(asOf)>29*86400000)))return;
 if(reason==='stale_weight')return e.weightDays>0&&asOf&&Date.parse(today)-Date.parse(asOf)>3*86400000?{weightDays:e.weightDays,spanDays:null,diary:null}:undefined;
 if(asOf && Date.parse(today)-Date.parse(asOf)>3*86400000)return;
 if(e.weightDays===0){return e.windowDays===0&&e.windowStart===null?{weightDays:0,spanDays:0,diary:null}:undefined;}
 try {
  const start=date(e.windowStart);
  if(!asOf||(Date.parse(asOf)-Date.parse(start))/86400000!==e.windowDays||e.weightDays>e.windowDays+1||Date.parse(today)-Date.parse(start)>29*86400000)return;
  const diaryReasons=['ready','missing_intake','possible_partial_logging','unstable_weight','implausible_estimate'];
  const diary=diaryReasons.includes(reason)&&e.windowDays>=21&&e.weightDays>=10&&count(e.loggedDays,e.windowDays)&&
   (reason==='missing_intake'?e.loggedDays<e.windowDays:e.loggedDays===e.windowDays)
    ?{loggedDays:e.loggedDays,days:e.windowDays}:null;
  return {weightDays:e.weightDays,spanDays:e.windowDays,diary};
 }catch{return;}
}
/** Optional server-scoped TDEE authorization deadline. No client identity allowlist. */
export function observationAccessValidUntil(value: unknown, now = Date.now()): number | undefined {
  const v = record(value);
  if (!Object.prototype.hasOwnProperty.call(v, 'accessValidUntil')) return undefined;
  const until = v.accessValidUntil;
  if (!Number.isSafeInteger(now) || typeof until !== 'number' || !Number.isSafeInteger(until) ||
      until <= now || until > now + 30000) throw Error('observation_access_expired');
  return until;
}
export function parseObservationProgram(value: unknown, now = Date.now()): ObservationProgram {
  const v = record(value);
  const accessValidUntil = observationAccessValidUntil(value, now);
  if (v.version !== 'dynamic-program-v1' || v.observationOnly !== true || v.observationVersion !== 'observation-v1' ||
      typeof v.premium !== 'boolean' || typeof v.enabled !== 'boolean' || typeof v.reviewDay !== 'number' ||
      !Number.isInteger(v.reviewDay) || v.reviewDay < 0 || v.reviewDay > 6 || v.reviewDue !== false ||
      v.proposal !== null || v.reviewPeriod !== null || typeof v.reason !== 'string') throw Error('invalid_observation');
  const today = date(v.today), nextReviewDate = date(v.nextReviewDate);
  // Civil dates may differ from UTC by one day. A wrong device clock fails
  // closed rather than allowing an indefinitely old, internally coherent payload.
  if (!Number.isFinite(now) || Math.abs(Date.parse(today) - Math.floor(now / 86400000) * 86400000) > 86400000) throw Error('invalid_observation');
  let estimate: ObservationEstimate | null = null;
  if (v.estimate !== null) {
    const e = record(v.estimate), kcal = nullableNumber(e.kcalPerDay);
    if (e.version !== 'observed-v1' || e.observationOnly !== true || e.observationVersion !== 'observation-v1' ||
        e.loggingCompleteness !== 'unverified' || (e.confidence !== null && e.confidence !== 'low') ||
        typeof e.reason !== 'string' || !['estimated','collecting','paused','stale','unavailable'].includes(String(e.status))) throw Error('invalid_observation');
    const asOf = e.asOf === null ? null : date(e.asOf);
    let coverage: ObservationEstimate['coverage'] = null;
    if (e.status === 'estimated') {
      // These mirror the deployed engine's contract, not clinical safety limits.
      // Today is incomplete and is never part of an observed-v1 estimate.
      if (!v.premium || !v.enabled || kcal === null || kcal < 1000 || kcal > 5000 || kcal % 50 !== 0 ||
          e.confidence !== 'low' || e.reason !== 'ready' || asOf === null ||
          Date.parse(today) - Date.parse(asOf) <= 0 || Date.parse(today) - Date.parse(asOf) > 3 * 86400000) throw Error('invalid_observation');
      const start = date(e.windowStart), days = (Date.parse(asOf) - Date.parse(start)) / 86400000;
      if (days < 21 || days > 28 || e.windowDays !== days || e.loggedDays !== days ||
          typeof e.weightDays !== 'number' || !Number.isInteger(e.weightDays) || e.weightDays < 10 || e.weightDays > days + 1 ||
          typeof e.weightTrendKgPerWeek !== 'number' || !Number.isFinite(e.weightTrendKgPerWeek)) throw Error('invalid_observation');
      const sensitivity = record(e.sensitivityKcal), low = nullableNumber(sensitivity.low), high = nullableNumber(sensitivity.high);
      if (low === null || high === null || low < 0 || low > kcal || high < kcal || high <= low ||
          low % 50 !== 0 || high % 50 !== 0) throw Error('invalid_observation');
      coverage = { start, end: asOf, days, loggedDays: days, weightDays: e.weightDays, sensitivityKcal: { low, high } };
    }
    if (e.status !== 'estimated' && kcal !== null) throw Error('invalid_observation');
    const status = e.status;
    if (status !== 'estimated' && status !== 'collecting' && status !== 'paused' && status !== 'stale' && status !== 'unavailable') throw Error('invalid_observation');
    const dataNeeds=status==='estimated'?undefined:parseBurnNeeds(e.dataNeeds,e.reason,asOf,today);
    const trackingProgress=v.premium&&v.enabled?parseBurnProgress(e,asOf,today,e.reason):undefined;
    estimate = { version: 'observed-v1', observationOnly: true, observationVersion:'observation-v1', status,
      reason:e.reason, kcalPerDay:kcal, asOf, weightTrendKgPerWeek:status === 'estimated' ? e.weightTrendKgPerWeek as number : null, confidence:e.confidence, loggingCompleteness:'unverified', coverage, ...(dataNeeds?{dataNeeds}:{}), ...(trackingProgress?{trackingProgress}:{}) };
  }
  return { version:'dynamic-program-v1', observationOnly:true, observationVersion:'observation-v1', premium:v.premium,
    enabled:v.enabled, reviewDay:v.reviewDay, today, nextReviewDate, reviewDue:false, proposal:null, reviewPeriod:null, reason:v.reason, estimate,
    ...(accessValidUntil === undefined ? {} : { accessValidUntil }) };
}
export async function requestObservation(input: {
  kind: ObservationKind; endpoint: string; apiKey: string; session: ObservationSession;
  expectedOwner: string; signal: AbortSignal; isCurrent: () => boolean; enabled: boolean;
  settings?: { enabled: boolean; reviewDay: number }; fetcher?: typeof fetch;
}): Promise<unknown> {
  if (!input.enabled) throw Error('observation_unavailable');
  if (input.signal.aborted || !input.isCurrent() || input.session.user.id !== input.expectedOwner) throw Error('account_changed');
  if (input.settings && (input.kind !== 'program' || typeof input.settings.enabled !== 'boolean' || !Number.isInteger(input.settings.reviewDay) || input.settings.reviewDay < 0 || input.settings.reviewDay > 6)) throw Error('invalid_request');
  const mode = input.kind === 'program' ? 'automatic-program-v1' : 'observed-progress-v1';
  const body = input.settings ? { action:'dynamic_settings', ...input.settings } : input.kind === 'progress' ? { userId: input.expectedOwner } : undefined;
  const response = await (input.fetcher ?? fetch)(input.endpoint + '?mode=' + mode, {
    method:body ? 'POST' : 'GET', signal:input.signal, cache:'no-store',
    headers: { Authorization:'Bearer ' + input.session.access_token, apikey:input.apiKey, 'Content-Type':'application/json' },
    ...(body ? {body:JSON.stringify(body)} : {}),
  });
  if (input.signal.aborted || !input.isCurrent()) throw Error('account_changed');
  if (!response.ok) throw Error(response.status === 403 ? 'observation_unavailable' : 'observation_request_failed');
  if (response.headers.get('X-Macrogoal-Observation') !== (input.kind === 'program' ? 'observation-v1' : 'observed-progress-v1')) throw Error('invalid_observation');
  const data: unknown = await response.json();
  const payload = record(data);
  if ('userId' in payload && payload.userId !== input.expectedOwner) throw Error('account_changed');
  if (input.signal.aborted || !input.isCurrent()) throw Error('account_changed');
  return data;
}

