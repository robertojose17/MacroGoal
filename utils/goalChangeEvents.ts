type Listener = (userId: string | undefined) => void;
const listeners = new Set<Listener>();
export function subscribeGoalChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function emitGoalChanged(userId?: string): void {
  for (const listener of [...listeners]) { try { listener(userId); } catch { /* Independent consumers must still invalidate. */ } }
}

const journeyListeners = new Set<(userId: string) => void>();
export function subscribeJourneyWeightChanged(listener: (userId: string) => void) {
  journeyListeners.add(listener);
  return () => { journeyListeners.delete(listener); };
}
export function emitJourneyWeightChanged(userId: string) {
  for (const listener of [...journeyListeners]) { try { listener(userId); } catch { /* Isolate display consumers. */ } }
}
