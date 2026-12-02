// Call after server-side token validation. An unavailable gate must not issue a new capability.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.83.0';

export async function erasureMediaAllowed(db: SupabaseClient, actor: string) {
  const { data, error } = await db.rpc('account_erasure_media_allowed_v1', { p_actor: actor });
  return !error && data === true;
}
