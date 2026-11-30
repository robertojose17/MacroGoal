/** A photo's historical weight comes only from its own linked check-in. */
export function progressPhotoWeightLbs(
  checkInId: string | null | undefined,
  weights: Readonly<Record<string, number | null>>,
): number | null {
  if (!checkInId || !Object.prototype.hasOwnProperty.call(weights, checkInId)) return null;
  const value = weights[checkInId];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function progressPhotoWeightLabel(weightLbs: number | null, locale: string): string {
  if (typeof weightLbs !== 'number' || !Number.isFinite(weightLbs) || weightLbs <= 0) {
    return locale.toLowerCase().startsWith('es') ? 'Sin peso asociado' : 'No linked weight';
  }
  return `${weightLbs.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} lbs`;
}
