import { createClient } from 'npm:@supabase/supabase-js@2.83.0';
import { uuid } from './erasureIdentity.ts';

export function serviceClient() {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('Account deletion is not configured');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function allowedActors(): string[] | null {
  // This version can run only against one explicit QA actor. The database
  // independently enforces the same scope; a live flag cannot widen it.
  if (Deno.env.get('ACCOUNT_ERASURE_MODE') !== 'qa') return [];
  const actor = (Deno.env.get('ACCOUNT_ERASURE_QA_ACTORS') ?? '').trim().toLowerCase();
  return uuid(actor) ? [actor] : [];
}

export function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });
}
