
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SearchCategory } from './foodSearchHybrid';
import type { OpenFoodFactsProduct } from './openFoodFacts';

const CACHE_KEY_PREFIX = '@food_search_cache:v3-review:';
const CACHE_INDEX_KEY = '@food_search_cache_index:v3-review';
const TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_ENTRIES = 50;

// The wire contract is a public catalog result. Reject old or malformed
// private/manual rows rather than allowing cross-account reuse or silently
// caching an incomplete result set. Keep verified portion evidence unchanged.
function publicProducts(value: unknown, category?: SearchCategory): value is OpenFoodFactsProduct[] {
  return Array.isArray(value) && value.every(p => !!p && typeof p === 'object' &&
    typeof p.code === 'string' && !!p.code &&
    ['supabase','usda','openfoodfacts'].includes(p._source) &&
    (!category || p._search_category === category) &&
    !p._manual_food_id && !p._manual_owner_id && !p._db_row &&
    (p._source !== 'usda' || p._usda_mass_basis_v1 === '100g' || p.requires_label_confirmation === true));
}

interface CacheEntry {
  products: OpenFoodFactsProduct[];
  timestamp: number;
}

function normalizeKey(query: string, category?: SearchCategory): string {
  const text = query.trim().toLowerCase();
  return category ? '\u0000category:' + JSON.stringify([category, text]) : text;
}

function storageKey(query: string, category?: SearchCategory): string {
  return `${CACHE_KEY_PREFIX}${normalizeKey(query,category)}`;
}

export async function getLocalCache(query: string, category?: SearchCategory): Promise<OpenFoodFactsProduct[] | null> {
  try {
    const key = storageKey(query,category);
    if (invalidated.has(key)) return null;
    const raw = await AsyncStorage.getItem(key);
    if (invalidated.has(key)) return null;
    if (!raw) {
      console.log('[FoodSearchCache] MISS');
      return null;
    }
    const entry: CacheEntry = JSON.parse(raw);
    const age = Date.now() - entry.timestamp;
    if (!publicProducts(entry.products,category) || !Number.isFinite(entry.timestamp) || age < 0 || age > TTL_MS) {
      console.log('[FoodSearchCache] Invalid or expired');
      // Do not delete from a read: a queued fresh write could win the race.
      // The bounded index evicts stale entries when subsequent writes arrive.
      return null;
    }
    console.log('[FoodSearchCache] HIT', entry.products.length, 'products');
    return entry.products;
  } catch (err) {
    console.warn('[FoodSearchCache] getLocalCache error (silent):', err);
    return null;
  }
}

let writeTail: Promise<void> = Promise.resolve();
const invalidated = new Set<string>();
const pendingWrites = new Map<string, symbol>();

export function setLocalCache(query: string, products: OpenFoodFactsProduct[], category?: SearchCategory): Promise<void> {
  if (!publicProducts(products,category)) products = []; // Do not retain old results after a non-cacheable complete response.
  const key = storageKey(query,category);
  const request = Symbol();
  pendingWrites.set(key,request);
  if (products.length === 0) invalidated.add(key);
  const operation = writeTail.then(async () => {
    try {
      await writeLocalCache(query,products,category);
      if (pendingWrites.get(key) === request) invalidated.delete(key);
    } finally {
      if (pendingWrites.get(key) === request) pendingWrites.delete(key);
    }
  });
  writeTail = operation.catch(() => {});
  return operation;
}

async function writeLocalCache(query: string, products: OpenFoodFactsProduct[], category?: SearchCategory): Promise<void> {
  try {
    const key = storageKey(query,category);
    const normalizedQuery = normalizeKey(query,category);
    const entry: CacheEntry = { products, timestamp: Date.now() };

    // Read current index
    let index: string[] = [];
    try {
      const rawIndex = await AsyncStorage.getItem(CACHE_INDEX_KEY);
      if (rawIndex) {
        index = JSON.parse(rawIndex);
      }
    } catch {
      index = [];
    }

    // Remove existing entry for this query (to re-insert at end = most recent)
    index = index.filter(q => q !== normalizedQuery);
    index.push(normalizedQuery);

    // Evict oldest entries if over limit
    const keysToDelete: string[] = [];
    while (index.length > MAX_ENTRIES) {
      const oldest = index.shift();
      if (oldest) {
        keysToDelete.push(`${CACHE_KEY_PREFIX}${oldest}`);
      }
    }

    // Write atomically
    const pairs: [string, string][] = [
      [key, JSON.stringify(entry)],
      [CACHE_INDEX_KEY, JSON.stringify(index)],
    ];
    await AsyncStorage.multiSet(pairs);

    if (keysToDelete.length > 0) {
      console.log('[FoodSearchCache] Evicting', keysToDelete.length, 'old entries');
      await AsyncStorage.multiRemove(keysToDelete);
    }

    console.log('[FoodSearchCache] Saved', products.length, 'products, index size:', index.length);
  } catch (err) {
    console.warn('[FoodSearchCache] setLocalCache error (silent):', err);
    throw err;
  }
}

/** Save only an optional portion already proven by the authenticated resolver.
 * This enriches the exact complete public search snapshot, not nutrition or
 * a diary record. Never resurrect a stale/cleared entry or extend its TTL.
 */
export function cacheVerifiedSearchPortion(query: string, category: SearchCategory, expected: OpenFoodFactsProduct, hydrated: OpenFoodFactsProduct, stillCurrent: () => boolean): Promise<void> {
  const sameName = (v: unknown) => typeof v === 'string' ? v.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ') : '';
  if (!publicProducts([expected],category) || expected._source !== 'supabase' ||
      !expected._db_id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(expected._db_id) || expected._serving_authority ||
      (Object.prototype.hasOwnProperty.call(expected,'requires_label_confirmation') && expected.requires_label_confirmation !== false) ||
      expected._db_id !== hydrated._db_id || !/^\d{1,20}$/.test(hydrated._usda_fdc_id ?? '') ||
      (expected._usda_fdc_id && expected._usda_fdc_id !== hydrated._usda_fdc_id) ||
      !sameName(expected.product_name || expected.generic_name) ||
      sameName(expected.product_name || expected.generic_name) !== sameName(hydrated.product_name || hydrated.generic_name)) return Promise.resolve();
  const evidence = hydrated._portion_evidence as {version?:unknown;provider?:unknown;fdcId?:unknown;foodDescription?:unknown;portions?:unknown[]}|undefined;
  if (!evidence || evidence.version !== 1 || evidence.provider !== 'usda' || evidence.fdcId !== hydrated._usda_fdc_id ||
      sameName(evidence.foodDescription) !== sameName(expected.product_name || expected.generic_name) ||
      !Array.isArray(evidence.portions) || !evidence.portions.length) return Promise.resolve();
  const key = storageKey(query,category);
  const operation = writeTail.then(async () => {
    if (!stillCurrent() || invalidated.has(key)) return;
    const raw = await AsyncStorage.getItem(key);
    if (!raw || !stillCurrent() || invalidated.has(key)) return;
    const entry: CacheEntry = JSON.parse(raw);
    const age = Date.now() - entry.timestamp;
    if (!publicProducts(entry.products,category) || !Number.isFinite(age) || age < 0 || age > TTL_MS) return;
    const index = entry.products.findIndex(p => JSON.stringify(p) === JSON.stringify(expected));
    if (index < 0 || !stillCurrent() || invalidated.has(key)) return;
    const products = entry.products.slice();
    // Copy only evidence/identity, not computed serving or nutrient changes.
    products[index] = {...expected,_usda_fdc_id:hydrated._usda_fdc_id,_portion_evidence:hydrated._portion_evidence};
    await AsyncStorage.setItem(key,JSON.stringify({products,timestamp:entry.timestamp}));
  });
  writeTail = operation.catch(() => {});
  return operation;
}

export async function clearExpiredCache(): Promise<void> {
  try {
    const rawIndex = await AsyncStorage.getItem(CACHE_INDEX_KEY);
    if (!rawIndex) return;

    const index: string[] = JSON.parse(rawIndex);
    const expiredKeys: string[] = [];
    const validQueries: string[] = [];

    for (const normalizedQuery of index) {
      try {
        const raw = await AsyncStorage.getItem(`${CACHE_KEY_PREFIX}${normalizedQuery}`);
        if (!raw) continue;
        const entry: CacheEntry = JSON.parse(raw);
        if (Date.now() - entry.timestamp > TTL_MS) {
          expiredKeys.push(`${CACHE_KEY_PREFIX}${normalizedQuery}`);
        } else {
          validQueries.push(normalizedQuery);
        }
      } catch {
        // Skip corrupt entries
      }
    }

    if (expiredKeys.length > 0) {
      await AsyncStorage.multiRemove(expiredKeys);
      await AsyncStorage.setItem(CACHE_INDEX_KEY, JSON.stringify(validQueries));
      console.log('[FoodSearchCache] Cleared', expiredKeys.length, 'expired entries');
    }
  } catch (err) {
    console.warn('[FoodSearchCache] clearExpiredCache error (silent):', err);
  }
}
