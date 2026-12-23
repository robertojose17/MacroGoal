import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { validProfileID,resolveProfileLink,isProfileForeignKey,writeTelemetryWithProfileFallback } from './profile-link.mjs';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

export async function handleLegacy(req: Request) {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const body = await req.json();
    const { action } = body;
    const reply = (value: Record<string,unknown>, status=200) => new Response(JSON.stringify(value), {
      status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
    const readProfile = (id:string) => supabase.from('users').select('id').eq('id',id).maybeSingle();


    // ─── start_session ──────────────────────────────────────────────────────────
    if (action === 'start_session') {
      const { user_id } = body;
      if (!validProfileID(user_id)) {
        return new Response(JSON.stringify({ error: 'valid_user_id_required' }), {
          status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      // Profile creation and client analytics can run concurrently. Do not
      // fabricate a profile or create an orphan funnel with a missing FK.
      const link = await resolveProfileLink(user_id, readProfile, { retryMissing:true });
      if (link.state === 'pending') return reply({ status:'profile_pending' },202);
      if (link.state !== 'ready') return reply({ error:'analytics_temporarily_unavailable' },503);

      // Return existing incomplete session if one exists
      const { data: existing, error: existingError } = await supabase
        .from('onboarding_funnel')
        .select('session_id')
        .eq('user_id', user_id)
        .eq('completed', false)
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (existingError) return reply({ error:'analytics_temporarily_unavailable' },503);

      if (existing?.session_id) {
        return new Response(JSON.stringify({ session_id: existing.session_id }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      // Create new session
      const session_id = crypto.randomUUID();
      const now = new Date().toISOString();
      const { error } = await supabase.from('onboarding_funnel').insert({
        session_id,
        user_id,
        max_step_reached: 0,
        completed: false,
        paywall_shown: false,
        trial_started: false,
        trial_skipped: false,
        started_at: now,
        updated_at: now,
      });

      if (error) {
        if (isProfileForeignKey(error,'onboarding_funnel')) {
          // A concurrent deletion/profile transition may happen after the read.
          return reply({ status:'profile_pending' },202);
        }
        console.warn('[track-onboarding] session unavailable', { code:error.code ?? 'unknown' });
        return reply({ error:'analytics_temporarily_unavailable' },503);
      }

      return new Response(JSON.stringify({ session_id }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // ─── track_event ────────────────────────────────────────────────────────────
    if (action === 'track_event') {
      const { session_id, user_id, event, step, properties } = body;
      if (!session_id || !event) {
        return new Response(JSON.stringify({ error: 'session_id and event required' }), {
          status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const now = new Date().toISOString();

      // Keep pre-profile events with their temporary session ID, unlinked.
      // Once the profile exists, the legacy backfill below links the funnel.
      const link = await resolveProfileLink(user_id, readProfile);
      let linkedUserId = link.userId;
      const ensured = await writeTelemetryWithProfileFallback(id => supabase
        .from('onboarding_funnel')
        .upsert(
          {
            session_id,
            user_id: id,
            max_step_reached: typeof step === 'number' ? step : 0,
            completed: false,
            paywall_shown: false,
            trial_started: false,
            trial_skipped: false,
            started_at: now,
            updated_at: now,
          },
          { onConflict: 'session_id', ignoreDuplicates: true }
        ), linkedUserId, 'onboarding_funnel');
      linkedUserId = ensured.userId;
      if (ensured.result?.error) {
        console.warn('[track-onboarding] funnel unavailable', {code:ensured.result.error.code ?? 'unknown'});
        return reply({error:'analytics_temporarily_unavailable'},503);
      }

      // Insert event record, preserving unlinked events when Auth/profile races.
      const eventWrite = await writeTelemetryWithProfileFallback(id => supabase.from('onboarding_events').insert({
        session_id,
        user_id: id,
        event,
        step: step ?? null,
        properties: properties ?? null,
        created_at: now,
      }), linkedUserId, 'onboarding_events');
      linkedUserId=eventWrite.userId;
      if (eventWrite.result?.error) {
        console.warn('[track-onboarding] event unavailable', { code:eventWrite.result.error.code ?? 'unknown' });
        // Analytics error is non-fatal. Do not report success for a failed event.
        return reply({ error:'analytics_temporarily_unavailable' },503);
      }

      // Backfill only a verified existing profile, only on an unbound funnel.
      if (linkedUserId) {
        await supabase
          .from('onboarding_funnel')
          .update({ user_id:linkedUserId, updated_at: now })
          .eq('session_id', session_id)
          .is('user_id', null);
      }

      // ── Update max_step_reached ───────────────────────────────────────────────
      if (typeof step === 'number') {
        const { data: funnelRow } = await supabase
          .from('onboarding_funnel')
          .select('max_step_reached')
          .eq('session_id', session_id)
          .maybeSingle();

        const currentStep = funnelRow?.max_step_reached ?? 0;
        if (step > currentStep) {
          await supabase
            .from('onboarding_funnel')
            .update({ max_step_reached: step, updated_at: now })
            .eq('session_id', session_id);
        } else {
          await supabase
            .from('onboarding_funnel')
            .update({ updated_at: now })
            .eq('session_id', session_id);
        }
      }

      // ── Paywall: trial ────────────────────────────────────────────────────────
      if (event === 'onboarding_paywall_start_trial') {
        await supabase
          .from('onboarding_funnel')
          .update({
            first_paywall_action: 'trial',
            paywall_action_at: now,
            paywall_shown_at: now,
            paywall_shown: true,
            trial_started: true,
            updated_at: now,
          })
          .eq('session_id', session_id)
          .is('first_paywall_action', null);
      }

      // ── Paywall: skip ─────────────────────────────────────────────────────────
      if (event === 'onboarding_paywall_skip') {
        await supabase
          .from('onboarding_funnel')
          .update({
            first_paywall_action: 'skip',
            paywall_action_at: now,
            paywall_shown_at: now,
            paywall_shown: true,
            trial_skipped: true,
            updated_at: now,
          })
          .eq('session_id', session_id)
          .is('first_paywall_action', null);
      }

      // ── Paywall shown (view only, no action yet) ───────────────────────────────
      if (event === 'onboarding_paywall_shown') {
        await supabase
          .from('onboarding_funnel')
          .update({ paywall_shown: true, paywall_shown_at: now, updated_at: now })
          .eq('session_id', session_id)
          .is('paywall_shown_at', null);
      }

      // ── Completed ─────────────────────────────────────────────────────────────
      if (event === 'onboarding_completed') {
        await supabase
          .from('onboarding_funnel')
          .update({ completed: true, completed_at: now, updated_at: now })
          .eq('session_id', session_id);
      }

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'unknown action' }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (e) {
    console.warn('[track-onboarding] analytics temporarily unavailable');
    return new Response(JSON.stringify({ error:'analytics_temporarily_unavailable' }), {
      status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}

