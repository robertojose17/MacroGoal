/** A printed package serving remains one serving, even if it contains two slices. */
type SearchServingProduct = {
  _search_category?: string;
  _declared_gram_serving_v1?: unknown;
  requires_label_confirmation?: boolean;
  _serving_authority?: string;
  _manual_food_id?: string;
  serving_size?: string;
  serving_quantity?: number | string;
};

export function searchPackageServing(product: SearchServingProduct | null) {
  if (!product || product._search_category !== 'barcode' || product.requires_label_confirmation) return null;
  const raw = product._declared_gram_serving_v1;
  const declared = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null;
  const grams = declared?.grams;
  const label = typeof declared?.label === 'string' ? declared.label.trim() : '';
  if (typeof grams !== 'number' || !Number.isFinite(grams) || grams <= 0 || grams > 100000 ||
    !label || label.length > 160 || /[<>]|[\u0000-\u001f]/.test(label)) return null;
  const count = label.match(/^(\d+(?:[.,]\d+)?)\s+(.+)$/);
  const unit = count && Number(count[1].replace(',', '.')) === 1 ? count[2] : null;
  const weightOnly = label === `${grams} g`;
  const massLabel = `${Number(grams.toFixed(4))} g`;
  const description = unit ?? (weightOnly ? 'serving' : `serving (${label})`);
  return { grams, description, label: weightOnly ? label : `${label} (${massLabel})`, unit, massLabel,
    servingContents: weightOnly || unit ? null : label };
}

/** The picker already has a count input. Display the unit being counted, not a second count. */
export function packageServingPickerLabel(serving: NonNullable<ReturnType<typeof searchPackageServing>>, locale: string) {
  const es = locale.toLowerCase().startsWith('es');
  const base = serving.unit && !/^(?:serving|porci[oó]n)$/i.test(serving.unit) ? serving.unit : es ? 'Porción' : 'Serving';
  const title = base.charAt(0).toUpperCase() + base.slice(1);
  const contents = serving.servingContents ? `${serving.servingContents}, ` : '';
  return `${title} (${contents}${serving.massLabel})`;
}

export function requiresSearchGramQuantity(product: SearchServingProduct | null, hasVerifiedPortion: boolean) {
  return (product?._search_category === 'generic' || product?._search_category === 'restaurant') && !product._manual_food_id &&
    product._serving_authority !== 'confirmed_correction' && !hasVerifiedPortion;
}

export function positiveServingQuantity(input: string): number | null {
  const text = input.trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : null;
}
