import { type OpenFoodFactsProduct } from './openFoodFacts';
import { getLocalCache, setLocalCache } from './foodSearchCache';
import { SUPABASE_PROJECT_URL, supabasePublicKey } from '@/lib/supabase/client';
const SUPABASE_TIMEOUT_MS = 5000;

export type SearchCategory = 'generic' | 'barcode' | 'restaurant';
type CategorizedProduct = OpenFoodFactsProduct & { _search_category?: SearchCategory };
function matchesCategory(products: OpenFoodFactsProduct[], category?: SearchCategory) {
  return !category || products.every(product => (product as CategorizedProduct)?._search_category === category);
}

export type SearchCompletion = 'live_complete' | 'live_partial' | 'live_unversioned' | 'cache_only' | 'failed' | 'update_required' | 'aborted';
export interface HybridSearchCallbacks {
  onLocalCacheHit?: (products: OpenFoodFactsProduct[]) => void;
  onSupabaseHit?: (products: OpenFoodFactsProduct[]) => void;
  /** Compatibility only: the Edge function owns provider fallback. */
  onOpenFoodFactsHit?: (products: OpenFoodFactsProduct[]) => void;
  onError?: (stage: 'supabase' | 'off', error: Error) => void;
  onComplete?: (outcome: SearchCompletion) => void;
}
type SearchResponse = { products: OpenFoodFactsProduct[]; partial: boolean; sourcesUnavailable: boolean; cacheable: boolean };
function aborted(): Error { const error = new Error('SEARCH_ABORTED'); error.name = 'AbortError'; return error; }

export async function fetchSearchResponse(query: string, abortSignal?: AbortSignal, timeoutMs = SUPABASE_TIMEOUT_MS, category?: SearchCategory): Promise<SearchResponse> {
  if (abortSignal?.aborted) throw aborted();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rejectCancellation: (reason: Error) => void = () => {};
  const cancellation = new Promise<never>((_,reject) => { rejectCancellation = reject; });
  const onExternalAbort = () => { controller.abort(); rejectCancellation(aborted()); };
  abortSignal?.addEventListener('abort',onExternalAbort);
  if (abortSignal?.aborted) onExternalAbort();
  timer = setTimeout(() => { controller.abort(); rejectCancellation(new Error('SEARCH_TIMEOUT')); },timeoutMs);
  try {
    // Catalog ranking is global. Do not wait on Auth or send an unused user ID.
    // The deadline covers response decoding, even if fetch/JSON ignores abort.
    return await Promise.race([cancellation,(async () => {
      const response = await fetch(SUPABASE_PROJECT_URL + '/functions/v1/search-foods',{
        method: 'POST',signal: controller.signal,
        headers: { 'Content-Type': 'application/json','Authorization': 'Bearer ' + supabasePublicKey },
        body: JSON.stringify({ query,limit: 30,review_capability: 'label_confirmation_v1', ...(category ? { category } : {}) }),
      });
      if (!response.ok) {
        if (response.status === 409 || response.status === 426) {
          const failure = await response.json().catch(() => null);
          if (response.status === 426 || (failure?.status === 'update_required' && failure?.error === 'SEARCH_REVIEW_UPDATE_REQUIRED')) throw new Error('SEARCH_REVIEW_UPDATE_REQUIRED');
        }
        if (response.status === 503) {
          const failure = await response.json().catch(() => null);
          if (failure?.status === 'partial' && Array.isArray(failure?.products) && failure.products.length === 0) {
            throw new Error('SEARCH_SOURCES_UNAVAILABLE');
          }
        }
        throw new Error('SEARCH_HTTP_' + response.status);
      }
      const data = await response.json();
      if (!data || !Array.isArray(data.products)) throw new Error('SEARCH_INVALID_RESPONSE');
      if (category && (data.category !== category || !matchesCategory(data.products,category))) throw new Error('SEARCH_INVALID_RESPONSE');
      const partial = data.status === 'partial';
      if (partial && data.products.length === 0) throw new Error('SEARCH_UNAVAILABLE');
      const sourcesUnavailable = partial && (!data.providers || ['db','usda','off'].some(stage => data.providers?.[stage] === 'unavailable'));
      return { products: data.products as OpenFoodFactsProduct[],partial,sourcesUnavailable,
        cacheable: !partial && data.ranking_version === 'food-v2' };
    })()]);
  } finally {
    if (timer) clearTimeout(timer);
    abortSignal?.removeEventListener('abort',onExternalAbort);
  }
}

// A brief, per-query cooldown avoids hammering an unavailable backend when a
// verified saved list exists. Never suppress the user's explicit Retry, a
// cold lookup, a successful refresh, or any review/update-required response.
const outageCooldownMs = 15_000;
const outage = new Map<string, { until: number; reason: string }>();
const outageKey = (query: string, category?: SearchCategory) => JSON.stringify([category ?? null, query.trim().toLowerCase()]);
function transient(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TypeError' ||
    ['SEARCH_TIMEOUT','SEARCH_SOURCES_UNAVAILABLE','SEARCH_UNAVAILABLE','SEARCH_HTTP_502','SEARCH_HTTP_503','SEARCH_HTTP_504','SEARCH_HTTP_429'].includes(error.message));
}
function rememberOutage(key: string, reason: string) {
  outage.delete(key);
  outage.set(key, { until: Date.now() + outageCooldownMs, reason });
  while (outage.size > 50) outage.delete(outage.keys().next().value!);
}

export async function hybridSearch(query: string, callbacks: HybridSearchCallbacks, abortSignal?: AbortSignal, category?: SearchCategory, options: { forceRefresh?: boolean } = {}): Promise<void> {
  const isAborted = () => abortSignal?.aborted === true;
  const key = outageKey(query, category);
  let outcome: SearchCompletion = 'failed';
  let hasSaved = false;
  try {
    const localProducts = await getLocalCache(query,category);
    if (isAborted()) { outcome = 'aborted'; return; }
    hasSaved = !!localProducts?.length && matchesCategory(localProducts, category);
    if (hasSaved) callbacks.onLocalCacheHit?.(localProducts!);
    const recentFailure = outage.get(key);
    if (hasSaved && !options.forceRefresh && recentFailure && recentFailure.until > Date.now()) {
      outcome = 'cache_only';
      callbacks.onError?.('supabase',new Error(recentFailure.reason));
      return;
    }
    if (recentFailure && recentFailure.until <= Date.now()) outage.delete(key);
    const result = await fetchSearchResponse(query,abortSignal,SUPABASE_TIMEOUT_MS,category);
    if (isAborted()) { outcome = 'aborted'; return; }
    outage.delete(key);
    callbacks.onSupabaseHit?.(result.products);
    outcome = result.partial ? 'live_partial' : result.cacheable ? 'live_complete' : 'live_unversioned';
    if (result.cacheable) setLocalCache(query,result.products,category).catch(() => {});
    else if (!result.partial) setLocalCache(query,[],category).catch(() => {});
    if (result.sourcesUnavailable) callbacks.onError?.('supabase',new Error('SEARCH_PARTIAL'));
  } catch (error) {
    if (isAborted()) { outcome = 'aborted'; return; }
    const failure = error instanceof Error ? error : new Error('SEARCH_UNAVAILABLE');
    if (failure.message === 'SEARCH_REVIEW_UPDATE_REQUIRED') {
      outcome = 'update_required';
      outage.delete(key);
      // Explicit upgrade denial immediately invalidates provisional selectability.
      callbacks.onSupabaseHit?.([]);
      setLocalCache(query,[],category).catch(() => {});
    } else {
      outcome = hasSaved ? 'cache_only' : 'failed';
      if (hasSaved && transient(failure)) rememberOutage(key,failure.message);
    }
    callbacks.onError?.('supabase',failure);
  } finally { callbacks.onComplete?.(isAborted()?'aborted':outcome); }
}
