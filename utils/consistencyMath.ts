// Single source of truth for client-side Consistency Score.
// Keep the social snapshot's server-side bands in sync.
export type ScoreLabel = 'Locked In' | 'On Track' | 'Slipping';

// A deviation above the goal is scored the same as the equivalent deviation
// below it. Invalid/negative inputs earn no points; very large deviations
// never create negative points.
function targetCloseness(pct: number): number {
  if (!Number.isFinite(pct) || pct <= 0) return 0;
  return Math.max(0, Math.min(pct, 200 - pct));
}

export function calcCalorieScore(pct: number): number {
  const closeness = targetCloseness(pct);
  if (closeness >= 95) return 30;
  if (closeness >= 85) return 24;
  if (closeness >= 70) return 18;
  if (closeness >= 50) return 12;
  return Math.min(6, (closeness / 50) * 6);
}

export function calcProteinScore(pct: number): number {
  const closeness = targetCloseness(pct);
  if (closeness >= 95) return 20;
  if (closeness >= 85) return 16;
  if (closeness >= 70) return 12;
  if (closeness >= 50) return 8;
  return Math.min(4, (closeness / 50) * 4);
}

export function calcDailyScore(
  hasTracking: boolean,
  calories: number,
  calorieTarget: number,
  protein: number,
  proteinTarget: number,
): number {
  // Some legacy screens pass true for an empty meal container.
  // Match the dashboard: confirmed positive nutrition is necessary.
  if (!hasTracking || !(Number.isFinite(calories) && calories > 0 || Number.isFinite(protein) && protein > 0)) return 0;

  const trackingPts = 50;
  const calPct = Number.isFinite(calorieTarget) && calorieTarget > 0 ? (calories / calorieTarget) * 100 : 0;
  const protPct = Number.isFinite(proteinTarget) && proteinTarget > 0 ? (protein / proteinTarget) * 100 : 0;

  const score = trackingPts + calcCalorieScore(calPct) + calcProteinScore(protPct);
  // "Locked In" requires both targets within the existing 70%-130% band.
  // One perfect target cannot compensate for a major miss on the other.
  return targetCloseness(calPct) < 70 || targetCloseness(protPct) < 70
    ? Math.min(79, score)
    : score;
}

export function getLabel(score: number): ScoreLabel {
  if (score >= 80) return 'Locked In';
  if (score >= 60) return 'On Track';
  return 'Slipping';
}

export function getLabelColor(label: ScoreLabel): string {
  if (label === 'Locked In') return '#5CB97B';
  if (label === 'On Track') return '#F59E0B';
  return '#EF4444';
}
