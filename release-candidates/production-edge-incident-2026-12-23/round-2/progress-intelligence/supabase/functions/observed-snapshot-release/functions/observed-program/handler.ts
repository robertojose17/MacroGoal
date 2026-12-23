import { estimateFromSources, todayInZone } from '../dynamic-tdee/data.ts';
import { observedRateDiagnostic } from './rateDiagnostic.ts';
import { emptyTdee, type DailyBurnNeeds, type DynamicTdeeResult } from '../_shared/dynamic-tdee.ts';
import { parseObservedSnapshot, parseObservationContext } from './snapshot.ts';
import { observationHeaders as previewHeaders } from './dispatcher.ts';

export interface ObservationGoal {
  id: string; daily_calories: number; protein_g: number; carbs_g: number; fats_g: number; fiber_g: number;
  macro_preset: string | null; goal_type?: string; loss_rate_lbs_per_week?: number | null;
}
export interface ObservationContext {
  accessValidUntil?: number;
  analysisMode?: 'automatic-v1';
  ownerId: string; premium: boolean; enabled: boolean; reviewDay: number; today: string;
  nextReviewDate: string; reviewDue: boolean; currentGoal: ObservationGoal | null;
  fingerprint: string; proposal: null; safety: { enabled: false; eligibility: 'unverified' };
}
export interface ObservationDependencies {
  prepare?: (authorization:string) => Promise<void>;
  authenticate: (token: string) => Promise<string | null>;
  context: (authorization: string) => Promise<ObservationContext>;
  snapshot: (authorization: string) => Promise<unknown>;
  settings: (authorization: string, enabled: boolean, day: number) => Promise<ObservationContext>;
}
const knownErrors = new Set(['authentication_required','observation_unavailable','premium_required','invalid_request','profile_unavailable']);
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: previewHeaders });
const markedEstimate = (estimate: DynamicTdeeResult) => ({ ...estimate, observationOnly: true, observationVersion: 'observation-v1' });
function view(context: ObservationContext, estimate: DynamicTdeeResult | null, rateDiagnostic?: ReturnType<typeof observedRateDiagnostic>, needs?:DailyBurnNeeds) {
  return {
    ...(context.accessValidUntil === undefined ? {} : {accessValidUntil:context.accessValidUntil}),
    ...(rateDiagnostic === undefined ? {} : {rateDiagnostic}),
    ...(context.analysisMode === undefined ? {} : {analysisMode:context.analysisMode}),
    version: 'dynamic-program-v1', observationOnly: true, observationVersion: 'observation-v1', premium: context.premium, enabled: context.enabled,
    reviewDay: context.reviewDay, today: context.today, nextReviewDate: context.nextReviewDate,
    reviewDue: false, currentGoal: context.currentGoal, estimate: estimate ? {...markedEstimate(estimate),...(needs?{dataNeeds:needs}:{})} : null,
    reason: !context.premium ? 'premium_required' : !context.enabled ? 'disabled' : 'observation_only',
    proposal: null, reviewPeriod: null,
  };
}
function assertOwner(context: ObservationContext, owner: string) {
  if (!context || context.ownerId !== owner || context.safety?.enabled !== false ||
      context.safety?.eligibility !== 'unverified' || context.proposal !== null) throw new Error('observation_unavailable');
}
export function createObservationHandler(deps: ObservationDependencies, automatic = false) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: previewHeaders });
    if (!['GET','POST'].includes(req.method)) return reply(405, { error: 'method_not_allowed' });
    const params = new URL(req.url).searchParams;
    // Native GET adds a millisecond cache-buster. It is not request data.
    const cacheBusters = params.getAll('_');
    if (automatic && req.method === 'GET' && cacheBusters.length === 1 && /^[0-9]{13}$/.test(cacheBusters[0])) params.delete('_');
    const requestedView = params.get('view') ?? 'program';
    if (params.getAll('mode').length !== 1 || params.get('mode') !== (automatic ? 'automatic-program-v1' : 'observed-program-v1') || params.getAll('view').length > 1 || !['program','estimate'].includes(requestedView) ||
      [...params.keys()].some(k => !['mode','view'].includes(k))) return reply(400, { error: 'invalid_request' });
    if (req.method === 'POST' && (requestedView === 'estimate' || automatic)) return reply(405, { error: 'method_not_allowed' });
    const authorization = req.headers.get('authorization') ?? '';
    if (!/^Bearer \S+$/i.test(authorization)) return reply(401, { error: 'authentication_required' });
    try {
      const owner = await deps.authenticate(authorization.slice(7));
      if (!owner) return reply(401, { error: 'authentication_required' });
      await deps.prepare?.(authorization);
      if (req.method === 'POST') {
        let context = await deps.context(authorization);
        assertOwner(context, owner);
        const text = await req.text();
        if (text.length > 2048) return reply(400, { error: 'invalid_request' });
        let body: Record<string, unknown>;
        try { body = JSON.parse(text); } catch { return reply(400, { error: 'invalid_request' }); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, { error: 'invalid_request' });
        // Recommendations and goal mutations are unconditionally unavailable, even if a
        // malicious client supplies a review ID, target numbers, or safety override.
        if (['dynamic_review','dynamic_accept','dynamic_reject'].includes(String(body.action)))
          return reply(409, { error: 'safety_review_required' });
        if (body.action !== 'dynamic_settings' || Object.keys(body).some(k => !['action','enabled','reviewDay'].includes(k)) ||
          typeof body.enabled !== 'boolean' || !Number.isInteger(body.reviewDay) || Number(body.reviewDay)<0 || Number(body.reviewDay)>6)
          return reply(400, { error: 'invalid_request' });
        if (body.enabled && !context.premium) return reply(403, { error: 'premium_required' });
        context = await deps.settings(authorization, body.enabled, Number(body.reviewDay));
        assertOwner(context, owner);
        // A successful observation settings mutation is not masked by a later source read.
        return reply(200, view(context, null));
      }
      // One bounded fresh GET read after a context race; no mutation replay and no access refresh replay.
      const readDeadline=Date.now()+15000;
      for(let attempt=0;attempt<2;attempt++) {
      const canRetry=()=>attempt===0&&automatic&&!req.signal.aborted&&Date.now()<readDeadline;
      const snapshot = parseObservedSnapshot(await deps.snapshot(authorization), owner);
      let context = snapshot.context;
      let estimate: DynamicTdeeResult | null = null;
      let needs:DailyBurnNeeds|undefined;
      let rateDiagnostic: ReturnType<typeof observedRateDiagnostic> | undefined;
      if (context.premium && context.enabled) {
        const now = new Date(snapshot.capturedAt);
        const sources = snapshot.sources!;
        if (todayInZone(now, sources.timezone) !== context.today) { if(canRetry())continue; return reply(409, { error: 'context_changed' }); }
        estimate = estimateFromSources(sources, now, automatic ? value=>{needs=value;} : undefined);
      }
      // The atomic snapshot may omit the caller-scoped access expiry. Re-read
      // the authoritative context even when observations are disabled; otherwise
      // a fresh provider grant loses its expiry on the disabled response path.
      const current = parseObservationContext(await deps.context(authorization), owner);
      if (current.fingerprint !== context.fingerprint || current.premium !== context.premium || current.enabled !== context.enabled)
        { if(canRetry())continue; return reply(409, { error: 'context_changed' }); }
      context = current;
      if(attempt>0&&(req.signal.aborted||Date.now()>=readDeadline))return reply(409,{error:'context_changed'});
      if(attempt>0&&context.premium&&(context.accessValidUntil??0)<=Date.now())return reply(403,{error:'observation_unavailable'});
      if (context.premium && context.enabled && requestedView === 'program')
        rateDiagnostic = observedRateDiagnostic(snapshot, owner, Date.now());
      return reply(200, requestedView === 'estimate' ? {...markedEstimate(estimate ?? emptyTdee()),...(context.accessValidUntil === undefined ? {} : {accessValidUntil:context.accessValidUntil})} : view(context, estimate, rateDiagnostic, needs));
      }
      return reply(409,{error:'context_changed'});
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const safe = knownErrors.has(message) ? message : 'source_error';
      if(automatic&&['observation_unavailable','premium_required','profile_unavailable','source_error'].includes(safe)) console.warn('[progress-automatic]',safe);
      return reply(safe === 'authentication_required' ? 401 : ['observation_unavailable','premium_required'].includes(safe) ? 403 : safe === 'invalid_request' ? 400 : 503, { error: safe });
    }
  };
}


