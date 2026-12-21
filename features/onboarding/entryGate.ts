export type EntryGate = { owner: string | null; state: 'checking' | 'unauthenticated' | 'verified' | 'incomplete' | 'unavailable' };
export function mayOpenTabs(owner: string | null, gate: EntryGate) {
  return owner !== null && gate.owner === owner && gate.state === 'verified';
}
export async function establishOnboardingProfile<T extends {id:string}>(
  owner: string, read: () => Promise<{data:T|null;error:unknown}>,
  provision: () => Promise<{data:unknown;error:unknown}>, isCurrent: () => boolean,
): Promise<T> {
  const initial = await read();
  if (!isCurrent() || initial.error) throw new Error('profile_unverified');
  if (initial.data) {
    if (initial.data.id !== owner) throw new Error('profile_unverified');
    return initial.data;
  }
  // Always re-read after provisioning: concurrent inserts or a lost HTTP
  // response can still leave a correctly committed owner profile.
  try { await provision(); } catch { /* the owner read is authoritative */ }
  if (!isCurrent()) throw new Error('profile_unverified');
  const confirmed = await read();
  if (!isCurrent() || confirmed.error || confirmed.data?.id !== owner) throw new Error('profile_unverified');
  return confirmed.data;
}
