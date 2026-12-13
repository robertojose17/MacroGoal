import {usePremium} from '@/hooks/usePremium';
import {planningUpgrade} from '@/utils/weeklyPremiumAccess';

import React, { useState, useCallback, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Share } from 'react-native';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import { IconSymbol } from '@/components/IconSymbol';
import { getAppLocale } from '@/lib/localization';
import { formatGroceryCategory } from '@/utils/groceryCategories';
import { formatGroceryAmount, parseGrocerySelections, safeGroceryText, type GroceryItem } from '@/utils/planningGroceries';
import { getGroceryList, getMultiPlanGroceryList, type GroceryListResponse } from '@/utils/mealPlansApi';

export default function MealPlanGroceryScreen() {
  const router = useRouter();
  const {ownerId,isPremium,loading:accessLoading,error:accessError,refreshPremiumStatus}=usePremium();
  const canLoad=!!ownerId&&isPremium&&!accessLoading&&!accessError;
  useFocusEffect(useCallback(()=>{void refreshPremiumStatus();},[refreshPremiumStatus]));
  const { t } = useTranslation();
  const locale = getAppLocale();
  const es = locale.toLowerCase().startsWith('es');
  const missingAmount = es ? 'Cantidad sin confirmar' : 'Amount not confirmed';
  const { planId, selections, rangeLabel,preparedPortions } = useLocalSearchParams<{
    planId?: string;
    selections?: string;
    rangeLabel?: string;
    preparedPortions?:string;
  }>();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  const [groceryData, setGroceryData] = useState<GroceryListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [checkedItems, setCheckedItems] = useState<Set<string>>(new Set());
  const loadVersion = useRef(0);

  const bgColor = isDark ? colors.backgroundDark : colors.background;
  const textColor = isDark ? colors.textDark : colors.text;
  const secondaryColor = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const cardBg = isDark ? colors.cardDark : colors.card;
  const borderColor = isDark ? colors.borderDark : colors.border;

  const loadGroceryList = useCallback(async () => {
    const version = ++loadVersion.current;
    setGroceryData(null);
    if(!canLoad)return;
    setLoading(true);
    setError(null);
    try {
      const selected = selections === undefined ? undefined : parseGrocerySelections(selections);
      const data = planId ? await getGroceryList(planId, selected)
        : selected ? await getMultiPlanGroceryList(selected, typeof rangeLabel === 'string' ? safeGroceryText(rangeLabel) : '')
        : null;
      if (version !== loadVersion.current) return;
      if (!data) {
        setGroceryData(null);
        setError(es ? 'Abre Planning y elige las fechas para generar la lista.' : 'Open Planning and choose dates to build the list.');
        return;
      }
      setGroceryData(data);
    } catch {
      if (version !== loadVersion.current) return;
      setGroceryData(null);
      setError(t('mealPlanGrocery.failedToLoad'));
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [planId, selections, rangeLabel, t, es, canLoad, ownerId]);

  useFocusEffect(
    useCallback(() => {
      void loadGroceryList();
      return () => { loadVersion.current++; };
    }, [loadGroceryList])
  );

  const scopeKey = JSON.stringify([planId, groceryData?.scope, groceryData?.selected_dates]);
  const getCheckKey = (item: GroceryItem) => JSON.stringify([scopeKey, item.key, item.amount]);
  const toggleItem = (item: GroceryItem) => {
    const key = getCheckKey(item);
    setCheckedItems(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const isDated = groceryData?.scope === 'selected_dates';
  const rangeSubtitle = isDated && typeof rangeLabel === 'string' ? safeGroceryText(rangeLabel) : '';
  const headerSubtitle = rangeSubtitle || safeGroceryText(groceryData?.plan_name ?? '');
  const datesText = groceryData?.selected_dates.join(', ') ?? '';
  const preparedNote=preparedPortions==='true'?(es?'Los pesos corresponden a las porciones preparadas del menú.':'Weights are for prepared portions as listed on the menu.'):'';
  const scopeText = isDated
    ? (es ? 'Fechas incluidas: ' : 'Selected dates: ') + datesText
    : groceryData?.scope === 'full_plan'
      ? (es ? 'Plan completo: una vez por cada día del menú' : 'Full plan: one of each menu day')
      : (es ? 'Referencia: un menú, sin fechas asignadas' : 'Reference: one menu, no dates assigned');
  const unavailable = groceryData?.unresolved_dates.join(', ');
  const missingDatesText = unavailable
    ? (es ? 'No hay menú para estas fechas: ' : 'No menu found for these dates: ') + unavailable : '';

  const handleShare = async () => {
    if (!groceryData) return;
    const titleLine = '🛒 ' + t('mealPlanGrocery.title') + (headerSubtitle ? ': ' + headerSubtitle : '');
    let message = titleLine + '\n' + (preparedNote ? preparedNote + '\n' : '') + scopeText + '\n' + (missingDatesText ? missingDatesText + '\n' : '') + '\n';
    groceryData.categories.forEach(cat => {
      message += cat.emoji + ' ' + formatGroceryCategory(cat.category, locale) + '\n';
      cat.items.forEach(item => {
        const checkMark = checkedItems.has(getCheckKey(item)) ? '✓ ' : '• ';
        const brand = item.brand ? ' (' + item.brand + ')' : '';
        message += '  ' + checkMark + item.name + brand + ' — ' + formatGroceryAmount(item, locale, missingAmount) + '\n';
      });
      message += '\n';
    });
    try {
      await Share.share({message, title: titleLine});
    } catch {
      // The native share sheet can be dismissed without making any changes.
    }
  };

  if(!canLoad){
    return <SafeAreaView style={[styles.container,{backgroundColor:bgColor,padding:20}]}>
      <TouchableOpacity accessibilityRole="button" onPress={()=>router.back()} style={{paddingVertical:12}}><Text style={{color:textColor}}>‹ {es?'Atrás':'Back'}</Text></TouchableOpacity>
      <Text accessibilityRole="header" style={{fontSize:26,fontWeight:'800',color:textColor}}>{es?'Lista de compras':'Grocery List'}</Text>
      {accessLoading?<ActivityIndicator style={{marginTop:24}} color={colors.primary}/>:accessError||!ownerId?
        <TouchableOpacity accessibilityRole="button" onPress={()=>void refreshPremiumStatus()}><Text style={{color:textColor,paddingVertical:12}}>{es?'No pudimos verificar tu acceso. Reintentar.':'Could not verify your access. Try again.'}</Text></TouchableOpacity>:
        <View style={{marginTop:14,backgroundColor:cardBg,borderColor,borderWidth:1,borderRadius:14,padding:16,gap:10}}>
          <Text style={{color:colors.primary,fontWeight:'800'}}>PREMIUM</Text>
          <Text style={{color:textColor,fontWeight:'700'}}>{es?'Convierte tu semana en una sola lista.':'Turn your scheduled meals into one shopping list.'}</Text>
          <Text style={{color:secondaryColor}}>{es?'Ejemplo de lista':'Example list'}</Text>
          <Text style={{color:textColor}}>{es?'• Arroz integral\n• Pechuga de pollo\n• Brócoli':'• Brown rice\n• Chicken breast\n• Broccoli'}</Text>
          <TouchableOpacity accessibilityRole="button" onPress={()=>router.push(planningUpgrade('grocery'))} style={{backgroundColor:'#07665A',padding:12,borderRadius:10}}><Text style={{color:'#fff',fontWeight:'700'}}>{es?'Desbloquear lista de compras':'Unlock Grocery List'}</Text></TouchableOpacity>
        </View>
      }
    </SafeAreaView>;
  }

  if (loading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top']}>
        <View style={[styles.header, { borderBottomColor: borderColor }]}>
          <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
            <IconSymbol ios_icon_name="chevron.left" android_material_icon_name="arrow-back" size={24} color={textColor} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: textColor }]}>{t('mealPlanGrocery.title')}</Text>
          <View style={styles.headerRight} />
        </View>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      </SafeAreaView>
    );
  }

  if (error || !groceryData) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top']}>
        <View style={[styles.header, { borderBottomColor: borderColor }]}>
          <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
            <IconSymbol ios_icon_name="chevron.left" android_material_icon_name="arrow-back" size={24} color={textColor} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: textColor }]}>{t('mealPlanGrocery.title')}</Text>
          <View style={styles.headerRight} />
        </View>
        <View style={styles.errorContainer}>
          <Text style={[styles.errorText, { color: textColor }]}>{error || t('mealPlanGrocery.noDataAvailable')}</Text>
          <TouchableOpacity style={[styles.retryButton, { backgroundColor: colors.primary }]} onPress={loadGroceryList}>
            <Text style={styles.retryButtonText}>{t('mealPlanGrocery.retry')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const totalItems = groceryData.categories.reduce((sum, cat) => sum + cat.items.length, 0);
  const checkedCount = groceryData.categories.reduce((sum, cat) =>
    sum + cat.items.filter(item => checkedItems.has(getCheckKey(item))).length, 0);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top']}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: borderColor }]}>
        <TouchableOpacity style={styles.backButton} onPress={() => {
          console.log('[MealPlanGrocery] Back button pressed');
          router.back();
        }}>
          <IconSymbol ios_icon_name="chevron.left" android_material_icon_name="arrow-back" size={24} color={textColor} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={[styles.headerTitle, { color: textColor }]}>{t('mealPlanGrocery.title')}</Text>
          {headerSubtitle.length > 0 && (
            <Text style={[styles.headerSubtitle, { color: secondaryColor }]} numberOfLines={1}>
              {headerSubtitle}
            </Text>
          )}
        </View>
        <TouchableOpacity style={styles.shareButton} onPress={handleShare} activeOpacity={0.7}>
          <IconSymbol ios_icon_name="square.and.arrow.up" android_material_icon_name="share" size={22} color={colors.primary} />
        </TouchableOpacity>
      </View>

      <View style={[styles.multiPlanBadge, { backgroundColor: isDark ? '#1A2A2A' : '#E6FAF8' }]}>
        <IconSymbol ios_icon_name="calendar" android_material_icon_name="calendar-today" size={14} color={colors.primary} />
        <Text style={[styles.multiPlanBadgeText, { color: colors.primary, flex: 1 }]}>{[scopeText,preparedNote].filter(Boolean).join("\n")}</Text>
      </View>
      {!!missingDatesText && (
        <Text style={[styles.emptyText, { color: secondaryColor, marginHorizontal: spacing.lg, marginBottom: spacing.md }]}>
          {missingDatesText}
        </Text>
      )}

      {/* Progress bar */}
      {totalItems > 0 && (
        <View style={[styles.progressBar, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
          <Text style={[styles.progressText, { color: secondaryColor }]}>
            {t('mealPlanGrocery.itemsChecked', { checkedCount, totalItems })}
          </Text>
          <View style={[styles.progressTrack, { backgroundColor: borderColor }]}>
            <View style={[styles.progressFill, { width: `${(checkedCount / totalItems) * 100}%`, backgroundColor: colors.success }]} />
          </View>
        </View>
      )}

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {groceryData.categories.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: cardBg }]}>
            <Text style={[styles.emptyTitle, { color: textColor }]}>{t('mealPlanGrocery.noItemsYet')}</Text>
            <Text style={[styles.emptyText, { color: secondaryColor }]}>
              {t('mealPlanGrocery.addFoodsToGenerate')}
            </Text>
          </View>
        ) : (
          groceryData.categories.map((cat) => (
            <View key={cat.category} style={styles.categorySection}>
              <View style={styles.categoryHeader}>
                <Text style={styles.categoryEmoji}>{cat.emoji}</Text>
                <Text style={[styles.categoryName, { color: textColor }]}>{formatGroceryCategory(cat.category, locale)}</Text>
              </View>

              <View style={[styles.categoryCard, { backgroundColor: cardBg }]}>
                {cat.items.map((item, idx) => {
                  const isChecked = checkedItems.has(getCheckKey(item));
                  const isLast = idx === cat.items.length - 1;

                  return (
                    <TouchableOpacity
                      key={item.key}
                      style={[
                        styles.groceryItem,
                        !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: borderColor },
                      ]}
                      onPress={() => toggleItem(item)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: isChecked }}
                      activeOpacity={0.7}
                    >
                      {/* Checkbox */}
                      <View style={[styles.checkbox, { borderColor: isChecked ? colors.success : borderColor, backgroundColor: isChecked ? colors.success : 'transparent' }]}>
                        {isChecked && (
                          <IconSymbol ios_icon_name="checkmark" android_material_icon_name="check" size={12} color="#fff" />
                        )}
                      </View>

                      {/* Item info */}
                      <View style={styles.groceryItemInfo}>
                        <Text style={[styles.groceryItemName, { color: textColor, textDecorationLine: isChecked ? 'line-through' : 'none', opacity: isChecked ? 0.5 : 1 }]}>
                          {item.name}
                        </Text>
                        {item.brand && (
                          <Text style={[styles.groceryItemBrand, { color: secondaryColor, opacity: isChecked ? 0.5 : 1 }]}>
                            {item.brand}
                          </Text>
                        )}
                      </View>

                      {/* Amount */}
                      <Text style={[styles.groceryItemAmount, { color: secondaryColor, opacity: isChecked ? 0.5 : 1 }]}>
                        {formatGroceryAmount(item, locale, missingAmount)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          ))
        )}

        <View style={styles.bottomSpacer} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  errorContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  errorText: { ...typography.body, textAlign: 'center', marginBottom: spacing.lg },
  retryButton: { paddingVertical: spacing.md, paddingHorizontal: spacing.xl, borderRadius: borderRadius.md },
  retryButtonText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backButton: { padding: spacing.xs, marginRight: spacing.sm },
  headerCenter: { flex: 1 },
  headerTitle: { ...typography.h3 },
  headerSubtitle: { ...typography.caption },
  headerRight: { width: 40 },
  shareButton: { padding: spacing.xs, minWidth: 40, alignItems: 'center' },
  multiPlanBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  multiPlanBadgeText: { fontSize: 13, fontWeight: '600' },
  progressBar: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  progressText: { ...typography.caption, marginBottom: 6 },
  progressTrack: { height: 4, borderRadius: borderRadius.full, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: borderRadius.full },
  scrollContent: { padding: spacing.md, paddingBottom: 60 },
  emptyCard: {
    borderRadius: borderRadius.lg,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  emptyTitle: { ...typography.h3 },
  emptyText: { ...typography.body, textAlign: 'center' },
  categorySection: { marginBottom: spacing.lg },
  categoryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  categoryEmoji: { fontSize: 20 },
  categoryName: { ...typography.bodyBold },
  categoryCard: {
    borderRadius: borderRadius.lg,
    overflow: 'hidden',
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.08)',
    elevation: 2,
  },
  groceryItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    gap: spacing.sm,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groceryItemInfo: { flex: 1 },
  groceryItemName: { ...typography.bodyBold, fontSize: 15 },
  groceryItemBrand: { ...typography.caption },
  groceryItemAmount: { ...typography.caption, fontWeight: '500' },
  bottomSpacer: { height: 40 },
});
