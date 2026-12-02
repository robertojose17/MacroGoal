// Offline contract for the replacement webhook. Not used by the deployed handler.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[\x21-\x7e]{1,255}$/;

type IdentityState =
  | { kind: 'live'; actor: string }
  | { kind: 'pending' | 'erased' | 'anonymous' | 'unknown' };
type Plan = {
  receiptId: string;
  eventType: string;
  action: 'current_pipeline' | 'omit_personal_event' | 'reconcile_transfer' | 'unresolved';
  reconcile: string[];
  allowUnfilteredPayload: boolean;
};
type Obj = Record<string, unknown>;
const asObject = (v: unknown): Obj => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('Malformed provider envelope');
  return v as Obj;
};
const requiredId = (v: unknown): string => {
  if (typeof v !== 'string' || !ID.test(v)) throw Error('Malformed provider identity');
  return UUID.test(v) ? v.toLowerCase() : v;
};
const optionalId = (v: unknown): string[] => v == null ? [] : [requiredId(v)];
const list = (v: unknown): string[] => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 100) throw Error('Malformed provider identities');
  return v.map(requiredId);
};

export function revenueCatErasureIdentities(payload: unknown) {
  const event = asObject(asObject(payload).event);
  const sources = list(event.transferred_from);
  const destinations = list(event.transferred_to);
  return {
    all: [...new Set([
      ...optionalId(event.app_user_id), ...optionalId(event.original_app_user_id),
      ...list(event.aliases), ...sources, ...destinations,
    ])].sort(),
    transfers: [...new Set([...sources, ...destinations])].sort(),
  };
}

// Resolve every identity again inside the durable apply fence. A plan derived
// from an earlier read is never authority to persist a payload or entitlement.
export function planRevenueCatErasure(payload: unknown, states: ReadonlyMap<string, IdentityState>): Plan {
  const event = asObject(asObject(payload).event);
  requiredId(event.id);
  const receiptId = event.id as string;
  if (typeof event.type !== 'string' || !/^[A-Z_]{1,64}$/.test(event.type)) throw Error('Malformed provider event type');
  const eventType = event.type;
  const ids = revenueCatErasureIdentities(payload);
  const writeable = (state: IdentityState | undefined): state is { kind: 'live'; actor: string } =>
    state?.kind === 'live' && UUID.test(state.actor);
  const excluded = ids.all.some(id => ['erased', 'pending'].includes(states.get(id)?.kind ?? 'unknown'));
  const unknown = ids.all.some(id => !states.has(id) || states.get(id)?.kind === 'unknown' ||
    (states.get(id)?.kind === 'live' && !writeable(states.get(id))));
  const base = { receiptId, eventType, reconcile: [], allowUnfilteredPayload: false };

  if (eventType === 'TRANSFER') {
    if (!ids.transfers.length) return { ...base, action: 'unresolved' };
    const actors = [...new Set(ids.transfers.flatMap(id => {
      const state = states.get(id);
      return writeable(state) ? [state.actor.toLowerCase()] : [];
    }))].sort();
    // Reconcile both live sides of transfer using current provider state. If an
    // identifier is unresolved, keep a retry without copying the event payload.
    return { ...base, action: unknown ? 'unresolved' : 'reconcile_transfer', reconcile: actors };
  }
  if (excluded) {
    const primary = optionalId(event.app_user_id)[0];
    const state = primary ? states.get(primary) : undefined;
    return { ...base, action: 'omit_personal_event', reconcile: writeable(state) ? [state.actor.toLowerCase()] : [] };
  }
  if (unknown || !ids.all.length) return { ...base, action: 'unresolved' };
  return { ...base, action: 'current_pipeline', allowUnfilteredPayload: false };
}
