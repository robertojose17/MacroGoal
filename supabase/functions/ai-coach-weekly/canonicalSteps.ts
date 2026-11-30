// A logged zero is valid. Missing dates/values are not observations.
export function stepsByDay(rows: Array<{ date: string; steps: number | null }>): Record<string, number> {
  const days: Record<string, number> = Object.create(null);
  for (const row of rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || typeof row.steps !== "number" ||
      !Number.isSafeInteger(row.steps) || row.steps < 0 || row.steps > 50000) continue;
    days[row.date] = row.steps;
  }
  return days;
}
