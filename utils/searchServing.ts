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
  const description = count && Number(count[1].replace(',', '.')) === 1
    ? count[2] : label === `${grams} g` ? 'serving' : `serving (${label})`;
  return { grams, description, label: label === `${grams} g` ? label : `${label} (${Number(grams.toFixed(4))} g)` };
}

export function requiresSearchGramQuantity(product: SearchServingProduct | null, hasVerifiedPortion: boolean) {
  return product?._search_category === 'generic' && !product._manual_food_id &&
    product._serving_authority !== 'confirmed_correction' && !hasVerifiedPortion;
}

export function positiveServingQuantity(input: string): number | null {
  const text = input.trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : null;
}
