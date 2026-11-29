/** Current weight comes from a saved weigh-in, not the editable profile mirror. */
export function coachCurrentWeight(rows: unknown, profileKg: unknown, today: string, historyReadFailed = false): {
  kg: number; date: string | null; source: "check_in" | "profile_fallback";
} | null {
  const validKg = (value: unknown): number | null => {
    if (typeof value !== "number" && (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value))) return null;
    const kg = Number(value);
    return Number.isFinite(kg) && kg > 0 ? kg : null;
  };
  if (historyReadFailed) return null;
  let latest: { kg: number; date: string; source: "check_in" } | null = null;
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (!row || typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date > today) continue;
      const kg = validKg(row.weight);
      if (kg !== null && (!latest || row.date > latest.date)) latest = { kg, date: row.date, source: "check_in" };
    }
  }
  if (latest) return latest;
  const kg = validKg(profileKg);
  return kg === null ? null : { kg, date: null, source: "profile_fallback" };
}

export function coachCurrentWeightPrompt(value: ReturnType<typeof coachCurrentWeight>, unit: "kg" | "lb"): string {
  if (!value) return "Current weight: unknown (no verified weight; do not infer one).";
  const shown = ((unit === "lb" ? value.kg * 2.2046226218 : value.kg)).toFixed(1).replace(/\.0$/, "");
  return value.source === "check_in"
    ? `Current weight: ${shown} ${unit} (latest recorded check-in, ${value.date}; use this for current weight).`
    : `Current weight: not verified. Profile fallback: ${shown} ${unit} (no valid check-in; disclose if relying on this).`;
}
