import {attachCatalogPortionSources} from '../_shared/catalogPortionBatch.mjs';
import {createSearchNutritionBatch,scheduleSearchNutritionBatch} from '../_shared/searchNutritionCapture.mjs';
// @ts-types="../_shared/searchHydration.d.mts"
import { hydrateSearchRows, hasCanonicalGramServing, normalizeSearchNutrition, searchNutritionIssue, serializeSearchProduct } from '../_shared/searchHydration.mjs';
import {usdaSearchNutriments} from '../_shared/nutritionProvider.mjs';
import { decorateCachedProducts } from '../_shared/portionCache.mjs';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { firstText, normalizeQuery, queryVariants, searchCatalog, ProviderHttpError, fetchOffSearch, openFoodFactsQuery } from './searchCore.ts';

import { catalogCategory, isSearchCategory, USDA_SEARCH_DATA_TYPES, usdaCategory, validGTIN, type SearchCategory } from './searchCategory.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function jsonResponse(data: unknown, status = 200, startedAt?: number): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json',
      ...(startedAt === undefined ? {} : { 'Server-Timing': 'search;dur=' + Math.max(0, Date.now() - startedAt) }) },
  });
}

// ---------------------------------------------------------------------------
// Data-quality scoring (0–13 pts)
// ---------------------------------------------------------------------------
function scoreProduct(p: Record<string, unknown>): number {
  const n = (p.nutriments ?? {}) as Record<string, unknown>;
  let score = 0;
  const kcal = Number(n['energy-kcal_100g'] ?? n['energy-kcal'] ?? 0);
  if (kcal > 0) score += 3;
  const protein = Number(n['proteins_100g'] ?? n['proteins'] ?? 0);
  if (protein > 0) score += 2;
  const carbs = Number(n['carbohydrates_100g'] ?? n['carbohydrates'] ?? 0);
  if (carbs > 0) score += 2;
  const fat = Number(n['fat_100g'] ?? n['fat'] ?? 0);
  if (fat > 0) score += 2;
  const fiberRaw = n['fiber_100g'] ?? n['fiber'];
  if (fiberRaw !== undefined && fiberRaw !== null && Number(fiberRaw) >= 0) score += 1;
  const sq = Number(p.serving_quantity ?? 0);
  if (sq > 0) score += 1;
  const name = String(p.product_name ?? '').trim();
  if (name.length > 0) score += 1;
  const grade = String(p.nutriscore_grade ?? '').trim().toLowerCase();
  if (grade && grade !== 'unknown') score += 1;
  return score;
}

// ---------------------------------------------------------------------------
// Composite relevance score for Supabase DB results
// ---------------------------------------------------------------------------
function compositeScore(
  row: Record<string, unknown>,
  query: string,
): number {
  const q = query.toLowerCase().trim();
  const name = firstText(row.product_name, row.name, row.generic_name).toLowerCase();
  const brand = String(row.brands ?? row.brand ?? '').toLowerCase().trim();

  let score = 0;

  // Name match bonuses
  if (name === q) score += 1000;
  else if (name.startsWith(q)) score += 500;
  else if (name.includes(q)) score += 200;

  // Brand match bonus
  if (brand && brand.includes(q)) score += 100;

  // Popularity signals
  const logs30 = Number(row.logs_last_30d ?? 0);
  score += logs30 * 3;

  const popularity = Number(row.popularity_score ?? 0);
  score += popularity;

  const dataQuality = Number(row.data_quality_score ?? 0);
  score += dataQuality;

  return score;
}

// ---------------------------------------------------------------------------
// Map a food_items DB row → OpenFoodFactsProduct shape
// ---------------------------------------------------------------------------
export function mapDbRowToOff(
  row: Record<string, unknown>,
  query: string,
  preserveServing = false,
): Record<string, unknown> {
  const normalized = normalizeSearchNutrition(row);
  if (!normalized.valid) {
    // Keep identity visible, but never send unsafe nutrient/serving numbers as selectable food.
    return {
      code: String(row.barcode ?? row.id ?? ''),
      product_name: firstText(row.product_name, row.name, row.generic_name),
      generic_name: firstText(row.generic_name), brands: firstText(row.brands, row.brand),
      _source: 'supabase', _db_id: String(row.id ?? ''),
      _usda_fdc_id: row.usda_fdc_id ? String(row.usda_fdc_id) : undefined,
      requires_label_confirmation: true,
      nutrition_issue: searchNutritionIssue(row, normalized.reason),
    };
  }
  const { nutriments, servingSize, hasCanonicalServing } = normalized;

  const servingCount = Number(row.serving_count ?? 1);
  const servingDescription = typeof row.serving_description === 'string' ? row.serving_description.trim() : '';
  const canonicalServing = servingDescription
    ? `${servingCount} ${servingDescription} (${servingSize} g)`
    : `${servingSize} g`;
  return {
    ...(preserveServing ? { _serving_authority: 'confirmed_correction' } : {}),
    code: String(row.barcode ?? row.id ?? ''),
    product_name: firstText(row.product_name, row.name, row.generic_name),
    generic_name: String(row.generic_name ?? '').trim(),
    brands: firstText(row.brands, row.brand),
    serving_size: !hasCanonicalServing ? '100 g' : preserveServing ? canonicalServing : String(row.serving_unit ? `${servingSize} ${row.serving_unit}` : `${servingSize} g`),
    serving_quantity: !hasCanonicalServing ? '100' : preserveServing ? String(servingSize) : String(row.serving_quantity ?? servingSize),
    nutriments,
    nutriscore_grade: row.nutriscore_grade ?? null,
    unique_scans_n: Number(row.popularity_score ?? row.search_count ?? 0),
    _source: 'supabase',
    _composite_score: compositeScore(row, query),
    _data_quality_score: scoreProduct({
      product_name: firstText(row.product_name, row.name, row.generic_name),
      serving_quantity: row.serving_quantity ?? servingSize,
      nutriscore_grade: row.nutriscore_grade,
      nutriments,
    }),
    _db_id: String(row.id ?? ''),
    _usda_fdc_id: row.usda_fdc_id ? String(row.usda_fdc_id) : undefined,
    _db_row: row,
  };
}

// ---------------------------------------------------------------------------
// Map USDA FoodData Central result → OpenFoodFactsProduct shape
// ---------------------------------------------------------------------------
export function mapUsdaToOff(item: Record<string, unknown>): Record<string, unknown> | null {
  const description = String(item.description ?? '').trim();
  if (!description) return null;

  const fdcId = item.fdcId ?? item.fdcid;
  const dataType = String(item.dataType ?? item.datatype ?? '').toLowerCase();
  const isBranded = dataType === 'branded';
  const sourceUnit = String(item.servingSizeUnit ?? '').trim().toLowerCase();
  const servingSizeUnit = sourceUnit === 'grm' ? 'g' : sourceUnit === 'onz' ? 'oz' : sourceUnit;
  if (isBranded && !/^(?:g|grams?|oz)$/.test(servingSizeUnit)) {
    const gtin=validGTIN(item.gtinUpc);
    if(!gtin)return null;
    const volume=/^(?:ml|millilit(?:er|re)s?|l|fl[ .]*oz)$/.test(servingSizeUnit);
    return {
      code:gtin, product_name:description, brands:String(item.brandOwner??item.brandName??'').trim(),
      _source:'usda', requires_label_confirmation:true, nutriments:{},
      nutrition_issue:volume?'volume_basis_requires_confirmation':'external_food_requires_confirmation',
    };
  }

  // Parse serving size for branded items (needed to normalize to per-100g)
  const servingSizeRaw = Number(item.servingSize ?? 0);
  // No conversion from a volume to a weight.
  const servingSizeG = !Number.isFinite(servingSizeRaw) ? 0 : servingSizeUnit === 'oz' ? servingSizeRaw * 28.349523125
    : /^(g|grams?)$/.test(servingSizeUnit) ? servingSizeRaw : 0;

  // The gram-based rows are already normalized; do not scale them again.
  const nutriments = usdaSearchNutriments({...item, servingSizeUnit});

  const brandOwner = String(item.brandOwner ?? item.brandName ?? '').trim();
  const servingGrams = servingSizeG > 0 ? +servingSizeG.toPrecision(8) : 100;
  const servingDisplay = `${servingGrams} g`;

  return {
    code: String(fdcId ?? ''),
    product_name: description,
    generic_name: '',
    brands: brandOwner,
    serving_size: servingDisplay,
    serving_quantity: String(servingGrams),
    nutriments,
    nutriscore_grade: null,
    unique_scans_n: 0,
    _source: 'usda',
    _usda_mass_basis_v1: '100g',
    _usda_fdc_id: String(fdcId ?? ''),
    _data_quality_score: scoreProduct({ product_name: description, nutriments }),
  };
}

// ---------------------------------------------------------------------------
// Map OFacts product → OpenFoodFactsProduct shape
// ---------------------------------------------------------------------------
function mapOffProduct(
  p: Record<string, unknown>,
  _score: number,
): Record<string, unknown> {
  // OFF *_100g may describe 100 ml. Search projection alone cannot prove a gram basis.
  // Keep the visible result and original label as explicitly unconfirmed text only.
  const rawLabel = typeof p.serving_size === 'string' ? p.serving_size.trim() : '';
  const label = rawLabel.length <= 160 && !/[\x00-\x1f<>]/.test(rawLabel) ? rawLabel : '';
  const hasVolume = /\b(?:ml|millilit(?:er|re)s?|lit(?:er|re)s?|fl[ .]*oz|fluid ounces?)\b|\d\s*l\b/i.test(label);
  const hasGrams = /\d(?:[.,]\d+)?\s*(?:g|grams?|kg|kilograms?)\b/i.test(label);
  return {
    code: String(p.code ?? '').trim(),
    product_name: firstText(p.product_name, p.generic_name),
    generic_name: firstText(p.generic_name),
    brands: firstText(p.brands),
    _source: 'openfoodfacts',
    requires_label_confirmation: true,
    nutrition_issue: hasVolume && !hasGrams ? 'volume_basis_requires_confirmation' : 'external_food_requires_confirmation',
    ...(label ? { unconfirmed_serving_label: label } : {}),
  };
}

// The existing nutrition basis is unchanged. This is display metadata only.
export function declaredGramServing(amount: number, label: unknown) {
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) return undefined;
  let text = typeof label === 'string' ? label.trim().replace(/\s+/g, ' ') : '';
  const statedMass = text.match(/^(.*?)\s*\(\s*(\d+(?:[.,]\d+)?)\s*g\s*\)$/i);
  if (statedMass && Math.abs(Number(statedMass[2].replace(',', '.')) - amount) < 0.00001) text = statedMass[1].trim();
  const safe = text.length <= 120 && !/[<>]/.test(text) ? text : '';
  // Reject a second quantitative basis, e.g. "1 cup (200 g)" or "30 mL".
  const isNamed = /^(?:\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?\s+)?[\p{L}][\p{L}\p{M} '-]*$/u.test(safe) &&
    !/^(?:mg|g|gramos?|grams?|kg|ml|l|oz|lb|fl\.? oz)s?$/i.test(safe.replace(/^[\d.,/ ]+/, ''));
  return {grams: amount, label: isNamed ? safe : `${amount} g`};
}

// Ranking RPC is unchanged. Hydration is a separately reviewed service-only read.
// A failed hydration preserves the coherent ranking snapshot and disables enrichment.
export async function handleSearch(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' },405);
  let query: string; let limit: number;
  let supportsLabelConfirmation = false;
  let category: SearchCategory | undefined;
  try {
    const body = await req.json();
    supportsLabelConfirmation = body?.review_capability === 'label_confirmation_v1';
    if (body?.category !== undefined) {
      if (!isSearchCategory(body.category)) throw new Error('Invalid category');
      category = body.category;
    }
    if (typeof body?.query !== 'string' || body.query.length > 160) throw new Error('Invalid query');
    query = body.query.trim(); limit = body.limit ?? 30;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || normalizeQuery(query).length < 2
      || normalizeQuery(query).split(' ').length > 12) throw new Error('Invalid query');
  } catch { return jsonResponse({ products: [],count: 0,error: 'Invalid search request' },400); }
  const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  const nutritionBatch=createSearchNutritionBatch();
  const uncertainProducts = new WeakSet<object>();
  let hydrationPartial = false;
  let requiresLabelConfirmation = false;
  const searchStarted = Date.now();
  function projectCatalogRow(row: Record<string, unknown>, query: string, protectedRow: boolean) {
    const product = mapDbRowToOff(row, query, protectedRow);
    if (category) {
      product._search_category = catalogCategory(row);
      if (product._search_category === 'barcode') {
        product._search_gtin = validGTIN(row.barcode);
        if (product.requires_label_confirmation !== true && hasCanonicalGramServing(row)) {
          const count = Number(row.serving_count ?? 1), name = firstText(row.serving_description);
          const named = name && Number.isFinite(count) && count > 0 && count <= 10000
            ? (/^\d/.test(name) ? name : `${count} ${name}`) : '';
          product._declared_gram_serving_v1 = declaredGramServing(Number(row.serving_size), named);
        }
      }
    }
    return product;
  }
  const result = await searchCatalog(query,limit,{
    skipFallback: () => requiresLabelConfirmation,
    db: async (normalized,signal,deadlineMs) => {
      const args = {p_queries: queryVariants(normalized), p_limit: limit};
      const { data,error } = await (category
        ? supabase.rpc('search_food_catalog_v3', {...args,p_category: category})
        : supabase.rpc('search_food_catalog_v2', args)).abortSignal(signal);
      if (error || !Array.isArray(data)) throw new Error('CATALOG_UNAVAILABLE');
      // Optional authority hydration shares the DB stage's existing deadline.
      // Preserve already-returned ranking rows rather than lose them while waiting
      // for enrichment. Reserve a small window for projection/ranking; do not
      // reduce the ranking RPC or any provider's search budget.
      const hydrationMs = deadlineMs === undefined ? 150 : Math.min(150, Math.max(0, deadlineMs - Date.now() - 25));
      const hydrated = await hydrateSearchRows(data, supabase, signal, hydrationMs);
      return hydrated.filter(({row}) => !category || catalogCategory(row) === category).map(({ row, authority }) => {
        const product = projectCatalogRow(row, normalized, authority === 'confirmed_correction');
        if (product.requires_label_confirmation === true) requiresLabelConfirmation = true;
        if (authority === 'unknown' || product.requires_label_confirmation === true || !hasCanonicalGramServing(row)) {
          uncertainProducts.add(product); hydrationPartial = true;
        }
        return product;
      });
    },
    usda: async (normalized,signal) => {
      const apiKey = Deno.env.get('USDA_SEARCH_API_KEY')?.trim();
      if (!apiKey) throw new Error('USDA_SEARCH_KEY_MISSING');
      const url = new URL('https://api.nal.usda.gov/fdc/v1/foods/search');
      url.searchParams.set('query', normalizeQuery(normalized));
      url.searchParams.set('pageSize', '30');
      const response = category ? await fetch(new URL(url.pathname, url.origin), {
        method: 'POST', signal, redirect: 'error',
        headers: { 'X-Api-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({query: normalizeQuery(normalized), pageSize: 30,
          dataType: category === 'barcode' ? ['Branded'] : USDA_SEARCH_DATA_TYPES}),
      }) : await fetch(url, {
        signal, redirect: 'error', headers: { 'X-Api-Key': apiKey },
      });
      if (!response.ok) throw new ProviderHttpError('USDA_UNAVAILABLE',response.status);
      const body = await response.json();
      if (!Array.isArray(body.foods)) throw new Error('USDA_INVALID_RESPONSE');
      console.info('[search-foods] USDA search succeeded', { count: body.foods.length });
      nutritionBatch.add('usda',body.foods.filter((row:Record<string,unknown>|null)=>row&&
        (String(row.dataType??row.datatype??'').toLowerCase()!=='branded'||/^(?:g|grams?|oz)$/i.test(String(row.servingSizeUnit??'').trim()))));
      return body.foods.flatMap((raw: unknown) => {
        if (!raw || typeof raw !== 'object') return [];
        const row = raw as Record<string, unknown>;
        if (category && usdaCategory(row) !== category) return [];
        const product = mapUsdaToOff(row);
        if (!product) return [];
        if (product.requires_label_confirmation===true) {
          if (!supportsLabelConfirmation) return [];
          return [{...product,...(category ? {_search_category:category,_search_gtin:validGTIN(row.gtinUpc)} : {})}];
        }
        if (!category) return [product];
        const nutrients = product.nutriments as Record<string, unknown>;
        if (!['energy-kcal_100g','proteins_100g','carbohydrates_100g','fat_100g']
          .every(key => typeof nutrients[key] === 'number' && Number.isFinite(nutrients[key]) && Number(nutrients[key]) >= 0)) return [];
        // Keep FDC identity separate: a USDA result still opens by its FDC ID.
        return [{...product,_search_category:category,
          ...(category === 'barcode' ? {
            _search_gtin:validGTIN(row.gtinUpc),
            _declared_gram_serving_v1:declaredGramServing(
              Number(row.servingSize) * (/^(?:oz|onz)$/i.test(String(row.servingSizeUnit).trim()) ? 28.349523125 : 1),
              row.householdServingFullText),
          } : {})}];
      });
    },
    off: async (normalized,signal,deadlineMs) => {
      const url = 'https://world.openfoodfacts.org/cgi/search.pl?search_terms=' + encodeURIComponent(openFoodFactsQuery(normalized))
        + '&search_simple=1&action=process&json=1&page_size=20&sort_by=unique_scans_n'
        + '&fields=code,product_name,generic_name,brands,serving_size,serving_quantity,serving_quantity_unit,nutriments,nutrition_data_per,nutrition_data_prepared_per,nutrition,preparation,nutrient_levels,last_modified_t,image_url';
      const response = await fetchOffSearch(() => fetch(url,{ signal,headers: { 'User-Agent': 'MacroGoal/1.0 (contact@macrogoal.app)' } }), signal, deadlineMs ?? Date.now());
      if (!response.ok) throw new ProviderHttpError('OFF_UNAVAILABLE',response.status);
      const body = await response.json();
      if (!Array.isArray(body.products)) throw new Error('OFF_INVALID_RESPONSE');
      nutritionBatch.add('openfoodfacts',body.products);
      return body.products.flatMap((p: Record<string,unknown>) => {
        if (!p || (category && !validGTIN(p.code))) return [];
        const product = mapOffProduct(p,scoreProduct(p));
        return [category ? {...product,_search_category:'barcode',_search_gtin:validGTIN(p.code)} : product];
      });
    },
    allowOff: !category || category === 'barcode',
  });
  // Preserve received nutrition without extra provider calls or query/user history.
  const nutritionRuntime=(globalThis as typeof globalThis & {EdgeRuntime?:{waitUntil?:(promise:Promise<unknown>)=>void}}).EdgeRuntime;
  const nutrition_capture=scheduleSearchNutritionBatch(supabase,nutritionBatch,{waitUntil:typeof nutritionRuntime?.waitUntil==='function'?nutritionRuntime.waitUntil.bind(nutritionRuntime):undefined});
  result.products = await attachCatalogPortionSources(result.products,supabase,
    (row:Record<string,unknown>,protectedRow:boolean)=>projectCatalogRow(row,query,protectedRow),
    Math.min(800,Math.max(1,4200-(Date.now()-searchStarted))));
  if (category) {
    const count = result.products.length;
    result.products = result.products.filter(product => product._search_category === category);
    result.count = result.products.length;
    if (result.count < count) result.status = 'partial';
  }
  // Old clients default absent nutrition to zero and cannot safely consume review-only rows.
  // Gate only responses that actually contain confirmation-required results.
  const responseRequiresConfirmation = result.products.some(product => product.requires_label_confirmation === true);
  if (responseRequiresConfirmation) hydrationPartial = true;
  if (!supportsLabelConfirmation && responseRequiresConfirmation) {
    return jsonResponse({ products: [], count: 0, status: 'update_required',
      error: 'SEARCH_REVIEW_UPDATE_REQUIRED',
      message: 'Update MacroGoal to review this food safely. No food was added.' }, 409);
  }
  // Keep FDC identity through searchCore dedupe, then omit uncertain enrichment handles.
  const eligible = result.products.filter(product => !uncertainProducts.has(product));
  const decorated = await decorateCachedProducts(eligible, supabase, 150);
  let decoratedIndex = 0;
  result.products = result.products.map(product => uncertainProducts.has(product)
    ? serializeSearchProduct(product, true)
    : serializeSearchProduct(decorated[decoratedIndex++]));
  if (hydrationPartial) result.status = 'partial';
  // Empty + unavailable is not an authoritative no-results response.
  return jsonResponse({...result,...(category ? {category} : {}),nutrition_capture},result.count === 0 && result.status === 'partial' ? 503 : 200,searchStarted);
}
Deno.serve(handleSearch);


