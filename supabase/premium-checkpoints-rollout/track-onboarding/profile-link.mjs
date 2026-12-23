// Legacy telemetry must not block account creation or attach a nonexistent profile.
// The newer authenticated premium-checkpoint router is independent and unchanged.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validProfileID(value) {
  return typeof value === 'string' && uuid.test(value);
}
export async function resolveProfileLink(input, readProfile, { retryMissing = false, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  if (!validProfileID(input)) return { state: 'invalid', userId: null };
  try {
    for (let attempt = 0; attempt < (retryMissing ? 2 : 1); attempt++) {
      const { data, error } = await readProfile(input);
      if (error) return { state: 'unavailable', userId: null };
      if (data?.id === input) return { state: 'ready', userId: input };
      if (data) return { state: 'unavailable', userId: null };
      if (retryMissing && attempt === 0) await wait(150);
    }
    return { state: 'pending', userId: null };
  } catch {
    return { state: 'unavailable', userId: null };
  }
}
export function isProfileForeignKey(error, table) {
  const constraint = table === 'onboarding_funnel' ? 'onboarding_funnel_user_id_fkey' :
    table === 'onboarding_events' ? 'onboarding_events_user_id_fkey' : null;
  return !!constraint && error?.code === '23503' &&
    (error.constraint === constraint || (typeof error.message === 'string' && error.message.includes('"'+constraint+'"')));
}
export async function writeTelemetryWithProfileFallback(write, userId, table) {
  const result = await write(userId);
  // A confirmed FK violation means this attempt did not commit. Only this
  // specific constraint permits one anonymous retry; never replay an unknown write.
  if (userId && isProfileForeignKey(result?.error, table)) {
    return { result: await write(null), userId: null, recovered: true };
  }
  return { result, userId, recovered: false };
}
