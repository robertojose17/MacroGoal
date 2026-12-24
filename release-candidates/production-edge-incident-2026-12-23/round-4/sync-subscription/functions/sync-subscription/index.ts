import { readV2State } from './v2-positive.ts';
import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};


type PremiumState = 'active' | 'inactive' | 'unknown';
const PREMIUM_ALIASES = ['Macrogoal Pro', 'Premium', 'premium', 'macrogoal_pro', 'pro'];
function isObject(value: any): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function timestamp(value: any): number | null {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value))
    ? Date.parse(value) : null;
}
function classifyProvider(body: any, status: number, now: number): PremiumState {
  if (status !== 200 || !isObject(body?.subscriber?.entitlements)) return 'unknown';
  const { entitlements, subscriptions } = body.subscriber;
  let uncertain = false;
  for (const alias of PREMIUM_ALIASES) {
    if (!Object.prototype.hasOwnProperty.call(entitlements, alias)) continue;
    const entitlement = entitlements[alias];
    if (!isObject(entitlement)) { uncertain = true; continue; }
    let malformed = false;
    const graceValues = [entitlement.grace_period_expires_date];
    if (typeof entitlement.product_identifier === 'string' && isObject(subscriptions)) {
      const subscription = subscriptions[entitlement.product_identifier];
      if (subscription !== undefined && !isObject(subscription)) malformed = true;
      if (isObject(subscription)) graceValues.push(subscription.grace_period_expires_date);
    }
    for (const grace of graceValues) {
      if (grace === undefined || grace === null) continue;
      const graceEnd = timestamp(grace);
      if (graceEnd === null) malformed = true;
      else if (graceEnd > now) return 'active';
    }
    // Explicit null on an actual entitlement object, not missing/malformed.
    if (entitlement.expires_date === null) return 'active';
    const expiry = timestamp(entitlement.expires_date);
    if (expiry !== null && expiry > now) return 'active';
    if (expiry === null || malformed) uncertain = true;
  }
  return uncertain ? 'unknown' : 'inactive';
}
function classifyMirror(subscription: any, existingPremium: boolean, now: number): PremiumState {
  if (!isObject(subscription)) return 'unknown';
  // Preserve v37 legacy active/no-primary-expiry behavior without granting lifetime.
  // Do not infer expiration from a stale secondary current_period_end.
  if (subscription.status === 'active' &&
      (subscription.expiration_at === null || subscription.expiration_at === undefined)) {
    return 'unknown';
  }
  const rawExpiry = subscription.expiration_at ?? subscription.current_period_end;
  const expiry = timestamp(rawExpiry);
  if (rawExpiry !== null && rawExpiry !== undefined && expiry === null) return 'unknown';
  if (subscription.status === 'active' && expiry !== null && expiry > now) return 'active';
  const knownStatuses = ['active', 'inactive', 'canceled', 'unpaid', 'past_due', 'trialing'];
  if (expiry !== null && expiry <= now && knownStatuses.includes(subscription.status)) return 'inactive';
  if (subscription.status === 'inactive' && expiry === null && !existingPremium) return 'inactive';
  return 'unknown';
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const svcKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const rcApiKey = Deno.env.get('REVENUECAT_API_KEY')?.trim() ?? '';
  const rcApiKeyV2 = Deno.env.get('REVENUECAT_API_KEY_V2')?.trim() ?? '';

  const authReply = (status: 401 | 503, reason?: string) => {
    if (status === 503) console.warn('[sync-premium] Unavailable', { reason: reason ?? 'auth_unknown' });
    return new Response(JSON.stringify({
    error: status === 401 ? 'Unauthorized' : 'Subscription verification unavailable',
  }), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
  };
  const token = req.headers.get('Authorization')?.match(/^Bearer ([^\s,]+)$/i)?.[1];
  if (!token) return authReply(401);
  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  let user;
  try {
    const { data, error: authError } = await supabase.auth.getUser(token);
    if (authError && (authError.status == null || authError.status === 429 || authError.status >= 500)) {
      return authReply(503, 'auth_provider_error');
    }
    if (authError || !data?.user?.id || data.user.is_anonymous === true) return authReply(401);
    user = data.user;
  } catch {
    return authReply(503, 'auth_exception');
  }
  const admin = createClient(supabaseUrl, svcKey);

  try {
    const unavailable = (reason: string) => {
      console.warn('[sync-premium] Unavailable', { reason });
      return new Response(
      JSON.stringify({ error: 'Subscription verification unavailable' }),
      {
        status: 503,
        headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      },
    );
    };
    if (Deno.env.get('ACCOUNT_ERASURE_WRITER_FENCE_ENABLED') === 'true') {
      const { data: allowed, error: erasureError } = await admin.rpc('account_erasure_media_allowed_v1', { p_actor: user.id });
      if (erasureError) return unavailable('erasure_fence_error');
      if (allowed !== true) return authReply(401);
    }
    // Authentication can finish before the profile provisioning transaction.
    // Retry only a confirmed missing row, for the same authenticated account.
    // Do not create a profile, infer Free, retry database errors, or bypass deletion.
    const readProfile = (signal?: AbortSignal) => {
      const query = admin.from('users').select('updated_at, user_type').eq('id', user.id);
      return (signal ? query.abortSignal(signal) : query).maybeSingle();
    };
    let { data: profile, error: profileError } = await readProfile();
    if (profileError) return unavailable('profile_read_error');
    if (!profile) {
      // Only extend the wait for a freshly created Auth user. getUser(token)
      // supplied created_at; never accept account age/identity from the request.
      // Older, malformed, or future-created accounts retain the v50 short wait.
      const createdAt = timestamp(user.created_at);
      const retryStart = Date.now();
      const age = createdAt === null ? null : retryStart - createdAt;
      const recentAccount = age !== null && age >= 0 && age <= 30000;
      const profileDeadline = retryStart + (recentAccount ? 6000 : 1200);
      const delays = recentAccount ? [200, 500, 900, 1200, 1200, 1000] : [200, 400];
      const retryController = new AbortController();
      const signal = retryController.signal;
      const abortRetry = () => retryController.abort();
      const retryTimer = setTimeout(abortRetry, Math.max(1, profileDeadline - Date.now()));
      req.signal.addEventListener('abort', abortRetry, { once: true });
      if (req.signal.aborted) abortRetry();
      const retryExpired = () => signal.aborted || Date.now() >= profileDeadline;
      const retryReason = () => req.signal.aborted ? 'profile_retry_request_aborted' : 'profile_retry_budget_exhausted';
      const pause = (delay: number) => new Promise<void>(resolve => {
        if (retryExpired()) return resolve();
        const finish = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', finish);
          resolve();
        };
        const timer = setTimeout(finish, delay);
        signal.addEventListener('abort', finish, { once: true });
        if (retryExpired()) finish();
      });
      const verifyRetryFence = async (): Promise<Response | null> => {
        if (retryExpired()) return unavailable(retryReason());
        if (Deno.env.get('ACCOUNT_ERASURE_WRITER_FENCE_ENABLED') !== 'true') return null;
        try {
          const { data: allowed, error: fenceError } = await admin.rpc('account_erasure_media_allowed_v1', { p_actor: user.id }).abortSignal(signal);
          if (retryExpired()) return unavailable(retryReason());
          if (fenceError) return unavailable('profile_retry_fence_error');
          if (allowed !== true) return authReply(401);
          return null;
        } catch {
          return unavailable(retryExpired() ? retryReason() : 'profile_retry_fence_error');
        }
      };
      try {
        for (const delay of delays) {
          if (retryExpired() || Date.now() + delay >= profileDeadline) break;
          await pause(delay);
          if (retryExpired()) return unavailable(retryReason());
          const before = await verifyRetryFence();
          if (before) return before;
          try {
            ({ data: profile, error: profileError } = await readProfile(signal));
          } catch {
            return unavailable(retryExpired() ? retryReason() : 'profile_retry_read_error');
          }
          if (retryExpired()) return unavailable(retryReason());
          // Do not retry any genuine database error, such as duplicate rows,
          // permissions, or malformed results; only a successful missing read.
          if (profileError) return unavailable('profile_retry_read_error');
          const after = await verifyRetryFence();
          if (after) return after;
          if (retryExpired()) return unavailable(retryReason());
          if (profile) {
            console.info('[sync-premium] Profile available after bounded retry', { recent_account: recentAccount });
            break;
          }
        }
        if (retryExpired()) return unavailable(retryReason());
      } finally {
        clearTimeout(retryTimer);
        req.signal.removeEventListener('abort', abortRetry);
      }
    }
    if (!profile) return unavailable('profile_missing');
    const existingPremium = profile.user_type === 'premium';
    let providerState: PremiumState = 'unknown';

    if (rcApiKey.trim()) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(
          `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(user.id)}`,
          {
            headers: { Authorization: `Bearer ${rcApiKey}`, 'Content-Type': 'application/json' },
            signal: controller.signal,
          },
        );
        // HTTP 201 may mean a newly created subscriber; never use it to revoke.
        if (response.status === 200) {
          providerState = classifyProvider(await response.json(), response.status, Date.now());
        } else {
          console.warn('[sync-premium] Provider verification unavailable', response.status);
        }
      } catch {
        console.warn('[sync-premium] Provider verification unavailable');
      } finally {
        clearTimeout(timeout);
      }
    }

    let mirrorState: PremiumState = 'unknown';
    let mirrorConfirmedAbsent = false;
    let mirrorSnapshot: any = null;
    let mirrorReadSucceeded = false;
    if (providerState !== 'active') {
      const { data: subscription, error: subscriptionError } = await admin
        .from('subscriptions').select('id, user_id, updated_at, status, expiration_at, current_period_end')
        .eq('user_id', user.id).maybeSingle();
      if (!subscriptionError) {
        mirrorReadSucceeded = true;
        mirrorSnapshot = subscription;
        mirrorConfirmedAbsent = subscription === null;
        mirrorState = classifyMirror(subscription, existingPremium, Date.now());
      }
    }

    // Use v2 only with its complete, fresh official evidence. An absent mirror
    // is never by itself evidence of free access, and v2 may never downgrade.
    let v2State: PremiumState = 'unknown';
    const v2ReadStarted = Date.now();
    if (!rcApiKey && rcApiKeyV2 && mirrorState !== 'active') {
      v2State = await readV2State(user.id, rcApiKeyV2);
      if (v2State === 'active') providerState = 'active';
    }
    // Confirm the existing free state only for a complete negative v2 read and
    // successful queries proving a mirror is absent or unchanged/inactive. Do not change profile state
    // or timestamp. Re-read to reject concurrent profile/purchase updates.
    if (v2State === 'inactive' && mirrorReadSucceeded && (mirrorConfirmedAbsent || (mirrorState === 'inactive' && typeof mirrorSnapshot.id === 'string' && mirrorSnapshot.id.length > 0 && timestamp(mirrorSnapshot.updated_at) !== null && mirrorSnapshot.user_id === user.id)) && profile.user_type === 'free') {
      // The existing authority's protected test account registry can allow sandbox
      // rights. A production-only negative must not claim these actors are free.
      const { data: qaScope, error: qaError } = await admin.rpc('common_premium_qa_scope_v1', { p_actor: user.id });
      if (qaError || qaScope !== null) return unavailable(qaError ? 'qa_scope_error' : 'qa_scope_protected');
      const { data: latest, error: latestError } = await admin
        .from('users').select('updated_at, user_type').eq('id', user.id).maybeSingle();
      if (latestError || !latest || latest.user_type !== 'free' || latest.updated_at !== profile.updated_at) return unavailable(latestError ? 'profile_recheck_error' : 'profile_changed');
      const { data: latestMirror, error: latestMirrorError } = await admin
        .from('subscriptions').select('id, user_id, updated_at, status, expiration_at, current_period_end')
        .eq('user_id', user.id).maybeSingle();
      if (latestMirrorError) return unavailable('mirror_recheck_error');
      const unchangedMirror = mirrorConfirmedAbsent ? latestMirror === null :
        isObject(latestMirror) && latestMirror.id === mirrorSnapshot.id &&
        latestMirror.user_id === user.id && latestMirror.updated_at === mirrorSnapshot.updated_at &&
        latestMirror.status === mirrorSnapshot.status &&
        latestMirror.expiration_at === mirrorSnapshot.expiration_at &&
        latestMirror.current_period_end === mirrorSnapshot.current_period_end &&
        classifyMirror(latestMirror, false, Date.now()) === 'inactive';
      if (!unchangedMirror) return unavailable('mirror_changed');
      if (Deno.env.get('ACCOUNT_ERASURE_WRITER_FENCE_ENABLED') === 'true') {
        const { data: stillAllowed, error: recheckError } = await admin.rpc('account_erasure_media_allowed_v1', { p_actor: user.id });
        if (recheckError) return unavailable('erasure_fence_recheck_error');
        if (stillAllowed !== true) return authReply(401);
      }
      if (Date.now() - v2ReadStarted >= 30000) return unavailable('v2_evidence_stale');
      console.log('[sync-premium] Existing free state confirmed by v2');
      return new Response(JSON.stringify({ is_premium: false, user_type: 'free' }), {
        status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    let is_premium: boolean;
    if (providerState === 'active' || mirrorState === 'active') {
      is_premium = true;
    } else if (providerState === 'inactive' && mirrorState === 'inactive') {
      is_premium = false;
    } else {
      console.warn('[sync-premium] Access unverified', {
        provider: rcApiKey ? 'v1' : rcApiKeyV2 ? 'v2' : 'not_configured',
        mirror: mirrorState,
        v2_state: v2State,
        mirror_read: mirrorReadSucceeded ? 'ok' : 'unavailable',
        existing_free: profile.user_type === 'free',
      });
      return unavailable('access_unverified');
    }

    const newUserType = is_premium ? 'premium' : 'free';
    let update = admin.from('users').update({
      user_type: newUserType,
      updated_at: new Date().toISOString(),
    }).eq('id', user.id);
    update = profile.updated_at === null
      ? update.is('updated_at', null)
      : update.eq('updated_at', profile.updated_at);
    const { data: updated, error: updateError } = await update.select('id').maybeSingle();
    if (updateError || !updated) return unavailable(updateError ? 'profile_write_error' : 'profile_cas_conflict');

    console.log('[sync-premium] Subscription state synchronized');
    return new Response(JSON.stringify({ is_premium, user_type: newUserType }), {
      status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (e: any) {
    console.error('[sync-premium] error:', e);
    return new Response(JSON.stringify({ error: e.message ?? 'Internal error' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});

