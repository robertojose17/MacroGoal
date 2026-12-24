import { scheduleSearchPracticalPortion } from '@/utils/searchPracticalPortions';
import { cacheVerifiedSearchPortion } from '@/utils/foodSearchCache';
import { useFocusEffect } from '@react-navigation/native';
import { captureSelectedNutrition } from '@/utils/selectedNutritionCapture';
import { searchSelectionNeedsConfirmation, searchConfirmationRoute } from '@/utils/searchSelectionSafety';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  FlatList,
  ActivityIndicator,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { IconSymbol } from '@/components/IconSymbol';
import { type OpenFoodFactsProduct } from '@/utils/openFoodFacts';
import { ResultSource, SearchResultItem, buildResultItem, mergeProducts } from '@/utils/foodSearchUtils';
import { toLocalDateString } from '@/utils/dateUtils';
import FoodSearchCategoryBar from '@/components/FoodSearchCategoryBar';
import { hybridSearch, type SearchCategory } from '@/utils/foodSearchHybrid';
import { logFoodUsage } from '@/utils/logFoodUsage';
import FoodItemRow from '@/components/FoodItemRow';



// ─── Memoized row component ───────────────────────────────────────────────────

const SOURCE_BADGE: Record<ResultSource, string | null> = {
  local: '💾',
  supabase: null, // subtle check mark shown inline
  off: null,
};

const ResultRow = React.memo(
  ({
    item,
    isDark,
    onPress,
  }: {
    item: SearchResultItem;
    isDark: boolean;
    onPress: (item: SearchResultItem) => void;
  }) => {
    const { t, i18n } = useTranslation();
    const productName = item.product.product_name || item.product.generic_name || '';
    const brand = item.product.brands || '';
    const badge = SOURCE_BADGE[item.source];
    const isVerified = item.product._source === 'supabase' && !searchSelectionNeedsConfirmation(item.product);

    const handlePress = useCallback(() => {
      console.log('[FoodSearch] Product tapped:', productName, '| source:', item.source);
      onPress(item);
    }, [item, onPress, productName]);

    if (!productName) return null;

    const caloriesDisplay = Math.round(item.displayCalories);
    const proteinDisplay = Math.round(isFinite(item.displayProtein) ? item.displayProtein : 0);
    const carbsDisplay = Math.round(isFinite(item.displayCarbs) ? item.displayCarbs : 0);
    const fatsDisplay = Math.round(isFinite(item.displayFats) ? item.displayFats : 0);

    return (
      <View style={[styles.resultCard, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
        <View style={styles.resultContent}>
          <View style={{ flex: 1 }}>
            {/* Source badges */}
            {(isVerified || badge) && (
              <View style={styles.badgeRow}>
                {isVerified && <Text style={styles.verifiedBadge}>✓</Text>}
                {badge && !isVerified && <Text style={styles.cacheBadge}>{badge}</Text>}
              </View>
            )}
            {item.hasNutrition ? (
              <FoodItemRow
                name={productName}
                brand={brand || undefined}
                calories={caloriesDisplay}
                protein={proteinDisplay}
                carbs={carbsDisplay}
                fats={fatsDisplay}
                servingText={item.requiresQuantity ? t('foodSearch.nutritionPer100g') : item.servingText}
                onPress={handlePress}
                isDark={isDark}
              />
            ) : (
              <TouchableOpacity
                style={styles.noNutritionRow}
                onPress={handlePress}
                activeOpacity={0.7}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.productName, { color: isDark ? colors.textDark : colors.text }]} numberOfLines={2}>
                    {productName}
                  </Text>
                  {!!brand && (
                    <Text style={[styles.productBrand, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]} numberOfLines={1}>
                      {brand}
                    </Text>
                  )}
                  <Text style={[styles.noNutritionText, { color: colors.warning || '#FF9500' }]}>
                    {item.requiresConfirmation ? (i18n.language.startsWith('es') ? 'Confirma la etiqueta nutricional' : 'Confirm nutrition label') : t('foodSearch.nutritionNotAvailable')}
                  </Text>
                </View>
              </TouchableOpacity>
            )}
          </View>
          <IconSymbol
            ios_icon_name="chevron.right"
            android_material_icon_name="chevron-right"
            size={20}
            color={isDark ? colors.textSecondaryDark : colors.textSecondary}
          />
        </View>
      </View>
    );
  },
  (prev, next) =>
    prev.item === next.item &&
    prev.isDark === next.isDark,
);

ResultRow.displayName = 'ResultRow';

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function FoodSearchScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams();
  // Match the app's fixed light-palette policy without an impossible dark comparison.
  const isDark = false;

  const mealType = (params.meal as string) || 'breakfast';
  const date = (params.date as string) || toLocalDateString();
  const mode = params.mode as string;
  const context = params.context as string;
  const returnTo = params.returnTo as string;
  const targetMealId = params.mealId as string;
  const planId = params.planId as string;

  const [searchQuery, setSearchQuery] = useState('');
  const [searchCategory,setSearchCategory] = useState<SearchCategory>('generic');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [isSearching, setIsSearching] = useState(false); // true while any stage is pending
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [partialSearch, setPartialSearch] = useState(false);
  const [savedSearch, setSavedSearch] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const searchInputRef = useRef<TextInput>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  // Accumulated results map for the current query (reset on new query)
  const resultsMapRef = useRef<Map<string, SearchResultItem>>(new Map());
  const currentQueryRef = useRef<string>('');

  useEffect(() => {
    console.log('[FoodSearch] Screen mounted, meal:', mealType, 'date:', date);
    const focusTimeout = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 300);
    return () => {
      console.log('[FoodSearch] Screen unmounting, cleaning up...');
      clearTimeout(focusTimeout);
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      abortControllerRef.current?.abort();
    };
  }, [date, mealType]);

  useFocusEffect(useCallback(()=>()=>{abortControllerRef.current?.abort();if(debounceTimerRef.current)clearTimeout(debounceTimerRef.current);},[]));

  const performSearch = useCallback((query: string, category: SearchCategory, forceRefresh = false) => {
    console.log('[FoodSearch] ========== PERFORMING HYBRID SEARCH ==========');
    console.log('[FoodSearch] Query:', query);

    // Abort any in-flight search
    if (abortControllerRef.current) {
      console.log('[FoodSearch] Aborting previous search');
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    // Reset state for new query
    currentQueryRef.current = query;
    resultsMapRef.current = new Map();
    setResults([]);
    setErrorMessage(null);
    setPartialSearch(false);
    setSavedSearch(false);
    setHasSearched(true);
    setIsSearching(true);

    let practicalScheduled=false;
    let liveProducts: OpenFoodFactsProduct[] = [];
    hybridSearch(
      query,
      {
        onLocalCacheHit: (products) => {
          if (controller.signal.aborted) return;
          setSavedSearch(true);
          console.log('[FoodSearch] onLocalCacheHit —', products.length, 'products');
          const merged = mergeProducts(resultsMapRef.current, products, 'local', query);
          setResults(merged);
        },
        onSupabaseHit: (products) => {
          if (controller.signal.aborted) return;
          setSavedSearch(false);
          liveProducts=products;
          console.log('[FoodSearch] onSupabaseHit —', products.length, 'products');
          resultsMapRef.current = new Map(); // Server response replaces provisional cache, including [].
          const merged = mergeProducts(resultsMapRef.current, products, 'supabase', query);
          setResults(merged);
        },
        onOpenFoodFactsHit: (products) => {
          if (controller.signal.aborted) return;
          console.log('[FoodSearch] onOpenFoodFactsHit —', products.length, 'products');
          const merged = mergeProducts(resultsMapRef.current, products, 'off', query);
          setResults(merged);
        },
        onError: (stage, error) => {
          if (controller.signal.aborted) return;
          console.warn('[FoodSearch] Search error at stage:', stage, error.message);
          if (error.message === 'SEARCH_REVIEW_UPDATE_REQUIRED') {
            resultsMapRef.current.clear(); setResults([]);
            setErrorMessage(i18n.language.startsWith('es') ? 'Actualiza MacroGoal para revisar este alimento de forma segura. No se ha añadido nada.' : 'Update MacroGoal to review this food safely. Nothing has been added.');
            return;
          }
          // Preserve usable results, but do not present a partial search as exhaustive.
          if (resultsMapRef.current.size > 0) {
            if (error.message !== 'SEARCH_ABORTED') setPartialSearch(true);
            return;
          }
          if (['SEARCH_SOURCES_UNAVAILABLE','SEARCH_UNAVAILABLE','SEARCH_PARTIAL'].includes(error.message)) {
            setPartialSearch(true);
            setErrorMessage(i18n.language.startsWith('es')
              ? 'No pudimos consultar todas las fuentes de alimentos. Intenta de nuevo.'
              : "We couldn't check all food sources. Try again.");
            return;
          }
          setErrorMessage(t('foodSearch.connectionIssue'));
        },
        onComplete: (outcome) => {
          if (controller.signal.aborted) return;
          if(outcome==='live_partial')setPartialSearch(true);
          if(outcome==='live_complete'&&!practicalScheduled){
            practicalScheduled=true;
            scheduleSearchPracticalPortion(resultsMapRef.current,controller.signal,()=>!controller.signal.aborted&&currentQueryRef.current===query,setResults,(original, hydrated, stillCurrent) => {
              const expected=liveProducts.find(p=>p._db_id===original._db_id&&p.code===original.code);
              if(expected)void cacheVerifiedSearchPortion(query,category,expected,hydrated,stillCurrent).catch(()=>{});
            });
          }
          console.log('[FoodSearch] Search complete for query:', query);
          setIsSearching(false);
        },
      },
      controller.signal,
      category,
      { forceRefresh },
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i18n.language, t]);

  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    abortControllerRef.current?.abort();
    resultsMapRef.current = new Map();
    setResults([]);
    setErrorMessage(null);
    setPartialSearch(false);
    setSavedSearch(false);
    const trimmedQuery = searchQuery.trim();
    setIsSearching(trimmedQuery.length >= 2);

    if (trimmedQuery.length === 0) {
      console.log('[FoodSearch] Query empty — clearing results');
      abortControllerRef.current?.abort();
      resultsMapRef.current = new Map();
      setResults([]);
      setErrorMessage(null);
      setPartialSearch(false);
      setSavedSearch(false);
      setHasSearched(false);
      setIsSearching(false);
      return;
    }

    if (trimmedQuery.length < 2) {
      console.log('[FoodSearch] Query too short (<2 chars)');
      abortControllerRef.current?.abort();
      resultsMapRef.current = new Map();
      setResults([]);
      setErrorMessage(null);
      setPartialSearch(false);
      setSavedSearch(false);
      setHasSearched(false);
      setIsSearching(false);
      return;
    }

    console.log('[FoodSearch] Debouncing search for:', trimmedQuery);
    debounceTimerRef.current = setTimeout(() => {
      console.log('[FoodSearch] Debounce fired for:', trimmedQuery);
      performSearch(trimmedQuery,searchCategory);
    }, 350);
  }, [searchQuery, searchCategory, performSearch]);

  const handleSearchCategory = useCallback((category: SearchCategory) => {
    abortControllerRef.current?.abort();
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    setResults([]);
    setSearchCategory(category);
  }, []);

  const handleRetry = useCallback(() => {
    console.log('[FoodSearch] Retry button pressed');
    const trimmedQuery = searchQuery.trim();
    if (trimmedQuery && trimmedQuery.length >= 2) {
      performSearch(trimmedQuery,searchCategory,true);
    }
  }, [searchQuery, searchCategory, performSearch]);

  const handleSelectProduct = useCallback(
    (item: SearchResultItem) => {
      void captureSelectedNutrition(item.product).catch(()=>{});
      if (searchSelectionNeedsConfirmation(item.product)) {
        router.push(searchConfirmationRoute(item.product, { ...params, meal: mealType, date, mode, context, returnTo, mealId: targetMealId, planId }));
        return;
      }
      console.log('[FoodSearch] Product selected:', item.product.product_name, '| source:', item.source);
      console.log('[FoodSearch] Navigating to food-details, context:', context, 'returnTo:', returnTo);
      if (item.source === 'supabase' && item.product._db_id) {
        console.log('[FoodSearch] Logging food usage for catalog item:', item.product._db_id);
        try {
          logFoodUsage(item.product._db_id, 'search');
        } catch {
          // fire-and-forget, never block navigation
        }
      }
      router.push({
        pathname: '/food-details',
        params: {
          meal: mealType,
          date: date,
          offData: JSON.stringify(item.product),
          source: 'search',
          mode: mode,
          context: context,
          returnTo: returnTo,
          mealId: targetMealId,
          planId: planId,
        },
      });
    },
    [mealType, date, mode, context, returnTo, targetMealId, planId, router, params],
  );

  const renderResultItem = useCallback(
    ({ item }: { item: SearchResultItem }) => (
      <ResultRow item={item} isDark={isDark} onPress={handleSelectProduct} />
    ),
    [isDark, handleSelectProduct],
  );

  const keyExtractor = useCallback(
    (item: SearchResultItem, index: number) => item.product.code || `product-${index}`,
    [],
  );

  const renderFooter = useCallback(() => {
    if (!isSearching || results.length === 0) return null;
    return (
      <View style={styles.loadingMoreContainer}>
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={[styles.loadingMoreText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
          {t('foodSearch.loadingMore')}
        </Text>
      </View>
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSearching, results.length, isDark]);

  const renderEmptyState = () => {
    if (isSearching && results.length === 0) {
      return (
        <View style={styles.emptyState}>
          <ActivityIndicator size="large" color={colors.primary} style={{ marginBottom: spacing.lg }} />
          <Text style={[styles.emptyMessage, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {t('addFood.searching')}
          </Text>
        </View>
      );
    }

    if (errorMessage) {
      return (
        <View style={styles.emptyState}>
          <Text style={styles.emptyIcon}>⚠️</Text>
          <Text style={[styles.emptyTitle, { color: isDark ? colors.textDark : colors.text }]}>
            {partialSearch ? (i18n.language.startsWith('es') ? 'Búsqueda incompleta' : 'Incomplete search') : t('foodSearch.connectionIssueTitle')}
          </Text>
          <Text style={[styles.emptyMessage, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {errorMessage}
          </Text>
          <TouchableOpacity
            style={[styles.retryButton, { backgroundColor: colors.primary }]}
            onPress={handleRetry}
          >
            <Text style={styles.retryButtonText}>{t('common.retry')}</Text>
          </TouchableOpacity>
        </View>
      );
    }

    if (hasSearched && results.length === 0 && !isSearching) {
      return (
        <View style={styles.emptyState}>
          <Text style={styles.emptyIcon}>🔍</Text>
          <Text style={[styles.emptyTitle, { color: isDark ? colors.textDark : colors.text }]}>
            {t('foodSearch.noFoodsFound')}
          </Text>
          <Text style={[styles.emptyMessage, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {t('foodSearch.tryDifferent')}
          </Text>
        </View>
      );
    }

    if (searchQuery.trim().length > 0 && searchQuery.trim().length < 2) {
      return (
        <View style={styles.emptyState}>
          <IconSymbol ios_icon_name="pencil" android_material_icon_name="edit" size={40} color={colors.textSecondary} />
          <Text style={[styles.emptyTitle, { color: isDark ? colors.textDark : colors.text }]}>
            {t('foodSearch.keepTyping')}
          </Text>
          <Text style={[styles.emptyMessage, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {t('foodSearch.enterAtLeast2')}
          </Text>
        </View>
      );
    }

    return (
      <View style={styles.emptyState}>
        <IconSymbol ios_icon_name="magnifyingglass" android_material_icon_name="search" size={40} color={colors.textSecondary} />
        <Text style={[styles.emptyTitle, { color: isDark ? colors.textDark : colors.text }]}>
          {t('foodSearch.searchForFoods')}
        </Text>
        <Text style={[styles.emptyMessage, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
          {t('foodSearch.startTyping')}
        </Text>
      </View>
    );
  };

  const titleText = mode === 'ingredient' ? t('foodSearch.addIngredient') : t('foodSearch.searchFoodLibrary');

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]}
      edges={['top']}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.keyboardView}
        keyboardVerticalOffset={0}
      >
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => {
              console.log('[FoodSearch] Back button pressed');
              router.back();
            }}
            style={styles.backButton}
          >
            <IconSymbol
              ios_icon_name="chevron.left"
              android_material_icon_name="arrow-back"
              size={24}
              color={isDark ? colors.textDark : colors.text}
            />
          </TouchableOpacity>
          <Text style={[styles.title, { color: isDark ? colors.textDark : colors.text }]}>
            {titleText}
          </Text>
          <View style={{ width: 24 }} />
        </View>

        <View style={styles.searchContainer}>
          <View
            style={[
              styles.searchInputContainer,
              {
                backgroundColor: isDark ? colors.cardDark : colors.card,
                borderColor: isDark ? colors.borderDark : colors.border,
              },
            ]}
          >
            <IconSymbol
              ios_icon_name="magnifyingglass"
              android_material_icon_name="search"
              size={20}
              color={isDark ? colors.textSecondaryDark : colors.textSecondary}
            />
            <TextInput
              ref={searchInputRef}
              style={[styles.searchInput, { color: isDark ? colors.textDark : colors.text }]}
              placeholder={t('foodSearch.searchPlaceholder')}
              placeholderTextColor={isDark ? colors.textSecondaryDark : colors.textSecondary}
              value={searchQuery}
              onChangeText={(text) => {
                console.log('[FoodSearch] Search input changed:', text);
                abortControllerRef.current?.abort();
                setSearchQuery(text);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity
                onPress={() => {
                  console.log('[FoodSearch] Clear search button pressed');
                  abortControllerRef.current?.abort();
                  setSearchQuery('');
                }}
                style={styles.clearButton}
              >
                <IconSymbol
                  ios_icon_name="xmark.circle.fill"
                  android_material_icon_name="cancel"
                  size={20}
                  color={isDark ? colors.textSecondaryDark : colors.textSecondary}
                />
              </TouchableOpacity>
            )}
          </View>

          <FoodSearchCategoryBar query={searchQuery} value={searchCategory} onChange={handleSearchCategory} />
          {searchCategory === 'restaurant' && searchQuery.trim().length >= 2 && results.length > 0 && (
            <Text style={styles.categoryNote}>{t('foodSearch.restaurantCatalogNote')}</Text>
          )}

          {/* Subtle inline loading indicator — only shown when actively searching with no results yet */}
          {isSearching && results.length === 0 && (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={[styles.loadingText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                {t('addFood.searching')}
              </Text>
            </View>
          )}
        </View>

        <FlatList
          data={results}
          renderItem={renderResultItem}
          keyExtractor={keyExtractor}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={(savedSearch || partialSearch) && results.length > 0 ? (
            <TouchableOpacity accessibilityRole="button" disabled={isSearching} onPress={handleRetry} style={{ paddingVertical: 10, paddingHorizontal: 12 }}>
              <Text style={{ color: isDark ? colors.textSecondaryDark : colors.textSecondary }}>
                {savedSearch ? (i18n.language.startsWith('es') ? (isSearching ? 'Resultados guardados. Actualizando…' : 'Resultados guardados. Toca para actualizar.') : (isSearching ? 'Saved results. Refreshing…' : 'Saved results. Tap to refresh.')) : (i18n.language.startsWith('es') ? 'Puede haber más resultados. Toca para reintentar.' : 'More results may be available. Tap to retry.')}
              </Text>
            </TouchableOpacity>
          ) : null}
          ListEmptyComponent={renderEmptyState}
          ListFooterComponent={renderFooter}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          removeClippedSubviews={true}
          maxToRenderPerBatch={8}
          windowSize={7}
          initialNumToRender={10}
          updateCellsBatchingPeriod={50}
          onEndReachedThreshold={0.5}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  keyboardView: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingTop: Platform.OS === 'android' ? spacing.lg : 0,
    paddingBottom: spacing.md,
  },
  backButton: {
    padding: spacing.xs,
  },
  title: {
    ...typography.h3,
    flex: 1,
    textAlign: 'center',
  },
  searchContainer: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  searchInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderWidth: 1,
    gap: spacing.sm,
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    paddingVertical: spacing.xs,
  },
  clearButton: {
    padding: spacing.xs,
  },
  categoryNote: {color: colors.textSecondary, fontSize: 12, marginTop: 8},
  loadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  loadingText: {
    ...typography.caption,
  },
  loadingMoreContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
    gap: spacing.sm,
  },
  loadingMoreText: {
    ...typography.caption,
    fontSize: 13,
  },
  listContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: 120,
  },
  resultCard: {
    borderRadius: borderRadius.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.08)',
    elevation: 2,
  },
  resultContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  resultInfo: {
    flex: 1,
    gap: 4,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexWrap: 'wrap',
  },
  productName: {
    ...typography.bodyBold,
    fontSize: 16,
    lineHeight: 20,
    flexShrink: 1,
  },
  verifiedBadge: {
    fontSize: 12,
    color: '#34C759',
    fontWeight: '700',
  },
  cacheBadge: {
    fontSize: 11,
  },
  productBrand: {
    ...typography.caption,
    fontSize: 13,
  },
  productServing: {
    ...typography.caption,
    fontSize: 12,
    marginTop: 2,
  },
  macrosRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
    flexWrap: 'wrap',
  },
  macroText: {
    ...typography.caption,
    fontSize: 13,
    fontWeight: '600',
  },
  macroDivider: {
    ...typography.caption,
    fontSize: 13,
  },
  noNutritionText: {
    ...typography.caption,
    fontSize: 13,
    fontStyle: 'italic',
    marginTop: 4,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
  },
  noNutritionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xxl * 2,
  },
  emptyIcon: {
    fontSize: 80,
    marginBottom: spacing.lg,
  },
  emptyTitle: {
    ...typography.h2,
    marginBottom: spacing.sm,
    textAlign: 'center',
  },
  emptyMessage: {
    ...typography.body,
    textAlign: 'center',
    marginBottom: spacing.xl,
  },
  retryButton: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: borderRadius.md,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
});

