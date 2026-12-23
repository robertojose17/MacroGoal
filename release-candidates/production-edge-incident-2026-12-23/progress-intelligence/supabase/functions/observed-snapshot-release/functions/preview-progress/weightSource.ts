export interface WeightDataPoint {
  date: string;
  weightLbs: number;
}

export interface WeightSourceResult {
  points: WeightDataPoint[];
  usedLegacyFallback: boolean;
}

export interface CheckInWeightRow {
  date: string;
  weight: number;
  updated_at: string | null;
}

export function resolveWeightSource(checkInWeights: CheckInWeightRow[]): WeightSourceResult {
  const byDate = new Map<string, CheckInWeightRow>();
  for (const row of checkInWeights) {
    const kg = Number(row.weight);
    if (!Number.isFinite(kg) || kg <= 0 || kg > 1000 || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    const existing = byDate.get(row.date);
    if (!existing || (row.updated_at ?? '') > (existing.updated_at ?? '')) byDate.set(row.date, row);
  }
  const points = Array.from(byDate.values(), row => ({
    date: row.date,
    weightLbs: Number(row.weight) / 0.45359237,
  })).sort((a,b) => a.date.localeCompare(b.date));
  return { points, usedLegacyFallback: false };
}

export function daysBetween(dateA: string, dateB: string): number {
  const a = new Date(dateA + 'T00:00:00Z');
  const b = new Date(dateB + 'T00:00:00Z');
  return Math.abs((b.getTime() - a.getTime()) / 86400000);
}

