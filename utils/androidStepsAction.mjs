/** Android explicit action only. Background refresh never prompts or saves. */
export async function syncAndroidStepsFromAction({ read, ask, save, dayKey, isCurrent, now = () => new Date() }) {
  let date = now();
  let key = dayKey(date);
  if (!isCurrent()) return 'cancelled';
  let result = await read(date);
  if (!isCurrent()) return 'cancelled';
  if (!result) return 'unreadable';

  // The native method owns the permission dialog, update/install prompt and
  // settings recovery. The returned read is freshly sampled after the prompt.
  if (!result.available || result.permission !== 'granted') {
    result = await ask(date);
    if (!isCurrent()) return 'cancelled';
    if (!result) return 'unreadable';
    if (!result.available || result.permission !== 'granted') return 'needsAccess';
  }
  const current = now();
  const currentKey = dayKey(current);
  if (key !== currentKey) {
    // A permission dialog can cross midnight or change the local day.
    date = current;
    key = currentKey;
    result = await read(date);
    if (!isCurrent()) return 'cancelled';
    if (!result || !result.available || result.permission !== 'granted') return 'unreadable';
    if (key !== dayKey(now())) return 'unreadable';
  }
  if (result.error) return 'unreadable';
  if (result.steps === 0) return 'noData';
  if (!Number.isSafeInteger(result.steps) || result.steps <= 0 || result.steps > 50000)
    return 'unreadable';
  if (!isCurrent()) return 'cancelled';
  await save(result.steps, key);
  return 'saved';
}
