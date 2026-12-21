import type { AcceptedGoalSnapshot } from './activeGoal';

export type DayMacros = { calories: number; protein: number; carbs: number; fat: number };

export function readOnboardingDayTotals(payload: unknown): DayMacros | null {
  if (typeof payload !== 'object' || !payload || !('preview' in payload)) return null;
  const preview = payload.preview;
  if (typeof preview !== 'object' || !preview || !('dayTotals' in preview)) return null;
  const value = preview.dayTotals;
  if (typeof value !== 'object' || value === null) return null;
  const { calories, protein, carbs, fat } = value as Partial<DayMacros>;
  const amount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  return amount(calories) && calories > 0 && amount(protein) && amount(carbs) && amount(fat)
    ? { calories, protein, carbs, fat } : null;
}

export function onboardingDayGoal(goal: AcceptedGoalSnapshot): DayMacros {
  return { calories: goal.daily_calories, protein: goal.protein_g, carbs: goal.carbs_g, fat: goal.fats_g };
}
