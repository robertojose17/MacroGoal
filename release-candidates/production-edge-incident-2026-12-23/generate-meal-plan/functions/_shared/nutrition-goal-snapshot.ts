/** Accepted-goal provenance only. This module does not recommend or mutate targets. */
export const NUTRITION_GOAL_SNAPSHOT_VERSION = 'accepted-goal-v1';
const TARGET_KEYS = ['daily_calories', 'protein_g', 'carbs_g', 'fats_g', 'fiber_g'] as const;
export type NutritionGoalSnapshot = {
  version: typeof NUTRITION_GOAL_SNAPSHOT_VERSION;
  id: string;
  updated_at: string | null;
  daily_calories: number;
  protein_g: number;
  carbs_g: number;
  fats_g: number;
  fiber_g: number;
};

export class NutritionGoalContextError extends Error {
  constructor(public readonly code: 'active_goal_unavailable' | 'goal_source_unavailable' | 'goal_changed' | 'invalid_goal_snapshot', public readonly status: number) {
    super(code);
    this.name = 'NutritionGoalContextError';
  }
}

export function nutritionGoalSnapshot(value: unknown): NutritionGoalSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new NutritionGoalContextError('active_goal_unavailable', 409);
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || !row.id
    || !(row.updated_at === null || (typeof row.updated_at === 'string' && row.updated_at.trim() && Number.isFinite(Date.parse(row.updated_at))))
    || !TARGET_KEYS.every(key => typeof row[key] === 'number' && Number.isFinite(row[key]) && (row[key] as number) >= 0)
    || (row.daily_calories as number) <= 0) throw new NutritionGoalContextError('active_goal_unavailable', 409);
  return { version: NUTRITION_GOAL_SNAPSHOT_VERSION, id: row.id, updated_at: row.updated_at as string | null,
    daily_calories: row.daily_calories as number, protein_g: row.protein_g as number,
    carbs_g: row.carbs_g as number, fats_g: row.fats_g as number, fiber_g: row.fiber_g as number };
}

export function parseNutritionGoalSnapshot(value: unknown): NutritionGoalSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (value as Record<string, unknown>).version !== NUTRITION_GOAL_SNAPSHOT_VERSION
    || Object.keys(value).some(key => !['version', 'id', 'updated_at', ...TARGET_KEYS].includes(key))) {
    throw new NutritionGoalContextError('invalid_goal_snapshot', 400);
  }
  try { return nutritionGoalSnapshot(value); }
  catch { throw new NutritionGoalContextError('invalid_goal_snapshot', 400); }
}

export function sameNutritionGoalSnapshot(left: NutritionGoalSnapshot, right: NutritionGoalSnapshot): boolean {
  return left.version === right.version && left.id === right.id && left.updated_at === right.updated_at
    && TARGET_KEYS.every(key => left[key] === right[key]);
}

export function requireMatchingGoalSnapshot(current: NutritionGoalSnapshot, expected: unknown): void {
  // Existing authenticated clients can omit this. Updated clients always bind their reviewed snapshot.
  if (expected === undefined) return;
  if (!sameNutritionGoalSnapshot(current, parseNutritionGoalSnapshot(expected))) throw new NutritionGoalContextError('goal_changed', 409);
}

export async function readNutritionGoalSnapshot(db: any, owner: string): Promise<NutritionGoalSnapshot> {
  const { data, error } = await db.from('goals')
    .select('id, updated_at, daily_calories, protein_g, carbs_g, fats_g, fiber_g')
    .eq('user_id', owner).eq('is_active', true).maybeSingle();
  if (error) throw new NutritionGoalContextError('goal_source_unavailable', 503);
  return nutritionGoalSnapshot(data);
}

export async function recheckNutritionGoalSnapshot(db: any, owner: string, expected: NutritionGoalSnapshot): Promise<void> {
  const current = await readNutritionGoalSnapshot(db, owner);
  if (!sameNutritionGoalSnapshot(current, expected)) throw new NutritionGoalContextError('goal_changed', 409);
}
