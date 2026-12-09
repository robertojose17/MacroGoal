import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePremium } from '@/hooks/usePremium';
import { normalizeRecipes, useRecipeFinder, type RecipeResult } from '@/hooks/useRecipeFinder';
import { useColorScheme } from '@/hooks/useColorScheme';
import { getAppLocale } from '@/lib/localization';
import { colors, spacing } from '@/styles/commonStyles';
import { manualRecipeTarget } from '@/utils/manualPlanRecipe';
import { supabase } from '@/lib/supabase/client';
import { RecipeImage } from '@/components/RecipeImage';

export default function PlanRecipePicker() {
  const { planId, date, meal } = useLocalSearchParams();
  const target = manualRecipeTarget(planId, date, meal);
  const { loading, isPremium, ownerId, error, refreshPremiumStatus } = usePremium();
  const es = getAppLocale().startsWith('es');
  const title = es ? 'Añadir receta' : 'Add Recipe';
  const dark = useColorScheme() === 'dark';
  const ink = dark ? colors.textDark : colors.text;

  return <SafeAreaView style={{ flex: 1, backgroundColor: dark ? colors.backgroundDark : colors.background }} edges={['bottom']}>
    <Stack.Screen options={{ title, headerShown: true }} />
    {target && ownerId && isPremium ? <RecipeList key={ownerId} target={target} ownerId={ownerId} />
      : loading ? <ActivityIndicator style={styles.state} color={colors.primary} />
      : <View style={styles.state}>
        <Text style={{ color: ink }}>{error
          ? (es ? 'No pudimos verificar Premium.' : 'Could not verify Premium.')
          : (es ? 'Esta opción requiere un plan válido y Premium.' : 'This option requires an active plan and Premium.')}</Text>
        {!!error && <Pressable accessibilityRole="button" onPress={() => void refreshPremiumStatus()}>
          <Text style={{ color: colors.primary, paddingTop: spacing.md }}>{es ? 'Volver a verificar' : 'Check again'}</Text>
        </Pressable>}
      </View>}
  </SafeAreaView>;
}

function RecipeList({ target, ownerId }: { target: NonNullable<ReturnType<typeof manualRecipeTarget>>; ownerId: string }) {
  const router = useRouter();
  const es = getAppLocale().startsWith('es');
  const dark = useColorScheme() === 'dark';
  const ink = dark ? colors.textDark : colors.text;
  const surface = dark ? colors.cardDark : colors.card;
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [catalog, setCatalog] = useState<RecipeResult[]>([]);
  const { savedRecipes, loadSavedRecipes } = useRecipeFinder();
  const trimmed = query.trim();
  const pageSize = 24;
  useEffect(() => { void loadSavedRecipes(); }, [loadSavedRecipes]);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setFailed(false);
    const timer = setTimeout(async () => {
      try {
        // Plans only browses the saved catalog. Unlike the regular recipe search,
        // this does not ask a model to invent or import a new search result.
        let builder = supabase.from('recipes').select('id,title,description,image_url,source_name,source_url,prep_time_minutes,servings,calories_per_serving,protein_per_serving,carbs_per_serving,fat_per_serving,fiber_per_serving,ingredients,instructions,reviews,tags');
        if (trimmed) builder = builder.ilike('title', '%' + trimmed.replace(/[\\_%]/g, c => '\\' + c) + '%');
        const result = await builder.order('click_count', { ascending: false }).order('id')
          .range(page * pageSize, (page + 1) * pageSize - 1).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (result.error) throw result.error;
        const rows = result.data ?? [];
        const recipes = normalizeRecipes(rows.map(row => ({
          ...row, name: row.title,
          instructions: Array.isArray(row.instructions) ? row.instructions.map(step => {
            if (typeof step === 'string') return step;
            if (step && typeof step === 'object' && !Array.isArray(step)) return String(step.text ?? step.description ?? step.instruction ?? '');
            return '';
          }).filter(Boolean) : [],
        }))).map((recipe, index) => ({ ...recipe, servings: rows[index].servings ?? 0 }));
        setCatalog(current => page === 0 ? recipes : [...current, ...recipes]);
        setHasMore(rows.length === pageSize);
      } catch {
        if (!controller.signal.aborted) { setHasMore(false); setFailed(true); }
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, page === 0 && trimmed ? 300 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [trimmed, page, retry]);

  const saved = trimmed ? savedRecipes.filter(recipe => recipe.name?.toLowerCase().includes(trimmed.toLowerCase())) : savedRecipes;
  const rows = Array.from(new Map([...saved, ...catalog].map(recipe => [recipe.id, recipe] as const)).values());
  const onSearch = (value: string) => {
    if (value.trim() !== trimmed) { setCatalog([]); setPage(0); setBusy(true); setHasMore(false); }
    setQuery(value);
  };

  const openRecipe = (recipe: RecipeResult) => {
    router.push({ pathname: '/recipe-finder-detail', params: {
      recipe: JSON.stringify(recipe), planAddId: target.planId, planAddDate: target.date,
      planAddMeal: target.meal, planAddOwner: ownerId,
    } });
  };

  return <View style={{ flex: 1, backgroundColor: dark ? colors.backgroundDark : colors.background }}>
    <TextInput value={query} onChangeText={onSearch} maxLength={120} accessibilityLabel={es ? 'Buscar recetas' : 'Search recipes'}
      placeholder={es ? 'Buscar recetas' : 'Search recipes'} placeholderTextColor={dark ? colors.textSecondaryDark : colors.textSecondary}
      autoCorrect={false} style={[styles.search, { color: ink, backgroundColor: surface }]} />
    <FlatList data={rows} keyExtractor={item => item.id} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingHorizontal: spacing.md, paddingBottom: spacing.lg }}
      onEndReached={() => {
        if (hasMore && !busy && !failed) { setBusy(true); setPage(value => value + 1); }
      }}
      renderItem={({ item }) => <Pressable accessibilityRole="button" onPress={() => openRecipe(item)}
        style={[styles.row, { backgroundColor: surface }]}>
        <RecipeImage recipeId={item.image_url ? item.id : ''} initialUrl={item.image_url} style={styles.image} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: ink, fontSize: 16, fontWeight: '600' }}>{item.name}</Text>
          {item.diary_nutrition_complete !== false && <Text style={{ color: ink }}>{Math.round(item.calories_per_serving)} kcal / {es ? 'porción' : 'serving'}</Text>}
        </View>
      </Pressable>}
      ListEmptyComponent={!busy && !failed ? <View style={styles.state}>
        <Text style={{ color: ink }}>{es ? 'No encontramos recetas.' : 'No recipes found.'}</Text>
      </View> : null}
      ListFooterComponent={busy ? <ActivityIndicator style={styles.state} color={colors.primary} /> : failed
        ? <View style={styles.state}><Text style={{ color: ink }}>{es ? 'No pudimos cargar la biblioteca.' : 'Could not load the library.'}</Text>
          <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)}>
            <Text style={{ color: colors.primary, paddingTop: spacing.md }}>{es ? 'Reintentar' : 'Retry'}</Text>
          </Pressable></View> : null}
    />
  </View>;
}

const styles = StyleSheet.create({
  search: { margin: spacing.md, padding: spacing.md, borderRadius: 12, fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.sm, padding: spacing.sm, borderRadius: 12 },
  image: { width: 62, height: 62, borderRadius: 8 },
  state: { alignItems: 'center', padding: spacing.lg },
});
