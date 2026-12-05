import { nutritionForReuse } from '@/utils/nutritionContinuity';
import { knownNonnegative } from '@/utils/savedMealDraftContract';

import React, { useState, useCallback, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Alert, ActivityIndicator, KeyboardAvoidingView,
  Platform, Image, ImageSourcePropType, Modal,
} from 'react-native';
import { useRouter, Stack, useLocalSearchParams, useFocusEffect } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useTranslation } from 'react-i18next';
import { supabase } from '@/lib/supabase/client';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import { IconSymbol } from '@/components/IconSymbol';

// ─── Types ────────────────────────────────────────────────────────────────────

type MealTypeOption = 'breakfast' | 'lunch' | 'dinner' | 'snack';
const MEAL_TYPE_OPTIONS: MealTypeOption[] = ['breakfast', 'lunch', 'dinner', 'snack'];

interface Ingredient {
  name: string;
  grams: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number | null;
  nutrition_snapshot?: import('@/lib/supabase/types').Json | null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function resolveImageSource(source: string | number | ImageSourcePropType | undefined): ImageSourcePropType {
  if (!source) return { uri: '' };
  if (typeof source === 'string') return { uri: source };
  return source as ImageSourcePropType;
}

function FormLabel({ text, required, isDark }: { text: string; required?: boolean; isDark: boolean }) {
  const color = isDark ? colors.textSecondaryDark : colors.textSecondary;
  return (
    <View style={{ flexDirection: 'row', marginBottom: 6 }}>
      <Text style={[formStyles.label, { color }]}>{text}</Text>
      {required && <Text style={{ color: colors.error, fontSize: 12, marginLeft: 2 }}>*</Text>}
    </View>
  );
}

const formStyles = StyleSheet.create({
  label: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
});

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function RecipeEditScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { t } = useTranslation();

  const [loadingRecipe, setLoadingRecipe] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOwner, setIsOwner] = useState(false);

  // Form state
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [existingThumbnail, setExistingThumbnail] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [mealType, setMealType] = useState<MealTypeOption>('lunch');
  const [cuisine, setCuisine] = useState('');
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [instructions, setInstructions] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Quick Add modal state
  const [quickAddVisible, setQuickAddVisible] = useState(false);
  const [qaName, setQaName] = useState('');
  const [qaGrams, setQaGrams] = useState('');
  const [qaKcal, setQaKcal] = useState('');
  const [qaProtein, setQaProtein] = useState('');
  const [qaCarbs, setQaCarbs] = useState('');
  const [qaFat, setQaFat] = useState('');

  const bgColor = isDark ? colors.backgroundDark : colors.background;
  const textColor = isDark ? colors.textDark : colors.text;
  const secondaryColor = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const inputBg = isDark ? colors.cardDark : colors.card;
  const inputBorder = isDark ? colors.borderDark : colors.border;
  const cardBg = isDark ? colors.cardDark : colors.card;
  const cardBorder = isDark ? colors.cardBorderDark : colors.cardBorder;

  const inputStyle = [styles.input, { backgroundColor: inputBg, borderColor: inputBorder, color: textColor }];

  // ── Load recipe ──
  const loadRecipe = useCallback(async () => {
    if (!id) return;
    console.log('[RecipeEdit] Loading recipe:', id);
    setLoadingRecipe(true);
    setLoadError(null);
    try {
      const [recipeResult, userResult] = await Promise.all([
        supabase
          .from('meal_recipes')
          .select('id, name, cuisine, meal_type, description, thumbnail_url, ingredients, instructions, created_by')
          .eq('id', id)
          .single(),
        supabase.auth.getUser(),
      ]);

      if (recipeResult.error || !recipeResult.data) {
        console.error('[RecipeEdit] Error loading recipe:', recipeResult.error);
        setLoadError('recipeEdit.failedToLoad');
        return;
      }

      const recipe = recipeResult.data as any;
      const user = userResult.data?.user;

      if (!user || recipe.created_by !== user.id) {
        console.warn('[RecipeEdit] User is not the owner of this recipe');
        setLoadError('recipeEdit.notOwner');
        setIsOwner(false);
        return;
      }

      setIsOwner(true);
      setName(recipe.name || '');
      setDescription(recipe.description || '');
      setMealType((recipe.meal_type as MealTypeOption) || 'lunch');
      setCuisine(recipe.cuisine || '');
      setInstructions(recipe.instructions || '');
      setExistingThumbnail(recipe.thumbnail_url || null);

      // Parse ingredients — stored as [{name, amount}] or [{name, grams, kcal, protein, carbs, fat}]
      if (Array.isArray(recipe.ingredients)) {
        const parsed: Ingredient[] = [];
        for (const item of recipe.ingredients) {
          if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.name !== 'string' || !knownNonnegative(item.grams) || !knownNonnegative(item.kcal) || !knownNonnegative(item.protein) || !knownNonnegative(item.carbs) || !knownNonnegative(item.fat)) throw new Error('Ingredient nutrition is unavailable. Review the original recipe before editing.');
          parsed.push({ name: item.name, grams: item.grams, kcal: item.kcal, protein: item.protein, carbs: item.carbs, fat: item.fat,
            fiber:knownNonnegative(item.fiber)?item.fiber:null,nutrition_snapshot:nutritionForReuse(item.nutrition_snapshot) });
        }
        setIngredients(parsed);
      }

      console.log('[RecipeEdit] Recipe loaded:', recipe.name);
    } catch (err: any) {
      console.error('[RecipeEdit] Unexpected error:', err);
      setLoadError('recipeEdit.unexpectedError');
    } finally {
      setLoadingRecipe(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    loadRecipe();
  }, [loadRecipe]);

  // ── Consume pendingIngredient when screen regains focus ──
  useFocusEffect(
    useCallback(() => {
      const pending = (globalThis as any).__pendingIngredient;
      if (pending) {
        console.log('[RecipeEdit] Consuming pendingIngredient:', pending.name);
        setIngredients(prev => [...prev, pending as Ingredient]);
        (globalThis as any).__pendingIngredient = null;
      }
    }, [])
  );

  // ── Derived totals ──
  const totalKcal = ingredients.reduce((s, i) => s + i.kcal, 0);
  const totalProtein = ingredients.reduce((s, i) => s + i.protein, 0);
  const totalCarbs = ingredients.reduce((s, i) => s + i.carbs, 0);
  const totalFat = ingredients.reduce((s, i) => s + i.fat, 0);

  const totalKcalDisplay = String(Math.round(totalKcal));
  const totalProteinDisplay = String(Math.round(totalProtein));
  const totalCarbsDisplay = String(Math.round(totalCarbs));
  const totalFatDisplay = String(Math.round(totalFat));

  // ── Photo picker ──
  const handlePickPhoto = async () => {
    console.log('[RecipeEdit] Photo picker pressed');
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert(t('recipeEdit.permissionRequired'), t('recipeEdit.permissionMessage'));
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [4, 3],
      quality: 0.8,
    });
    if (!result.canceled && result.assets[0]) {
      console.log('[RecipeEdit] Photo selected:', result.assets[0].uri);
      setPhotoUri(result.assets[0].uri);
    }
  };

  const uploadPhoto = async (uri: string): Promise<string | null> => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return null;
      const ext = uri.split('.').pop() || 'jpg';
      const fileName = `${user.id}_${Date.now()}.${ext}`;
      const response = await fetch(uri);
      const blob = await response.blob();
      const { data, error } = await supabase.storage
        .from('recipe-images')
        .upload(fileName, blob, { contentType: `image/${ext}`, upsert: false });
      if (error) return null;
      const { data: urlData } = supabase.storage.from('recipe-images').getPublicUrl(data.path);
      return urlData.publicUrl;
    } catch {
      return null;
    }
  };

  // ── Ingredient picker ──
  const handleOpenLibrary = () => {
    console.log('[RecipeEdit] Library button pressed — opening food-search in ingredient mode');
    router.push({ pathname: '/food-search', params: { mode: 'ingredient' } });
  };

  const handleOpenBarcode = () => {
    console.log('[RecipeEdit] Barcode button pressed — opening barcode-scanner in ingredient mode');
    router.push({ pathname: '/barcode-scanner', params: { mode: 'ingredient' } });
  };

  const handleOpenQuickAdd = () => {
    console.log('[RecipeEdit] Quick Add button pressed — opening inline modal');
    setQuickAddVisible(true);
  };

  const handleQuickAddCancel = () => {
    console.log('[RecipeEdit] Quick Add modal cancelled');
    setQuickAddVisible(false);
    setQaName(''); setQaGrams(''); setQaKcal(''); setQaProtein(''); setQaCarbs(''); setQaFat('');
  };

  const handleQuickAddSubmit = () => {
    const trimmedName = qaName.trim();
    if (!trimmedName) {
      Alert.alert(t('recipeEdit.required'), t('recipeEdit.enterIngredientName'));
      return;
    }
    const kcalNum = parseFloat(qaKcal);
    if (!qaKcal.trim() || isNaN(kcalNum) || kcalNum < 0) {
      Alert.alert(t('recipeEdit.required'), t('recipeEdit.enterCalories'));
      return;
    }
    if (![qaGrams, qaKcal, qaProtein, qaCarbs, qaFat].every(value => value.trim() !== '' && knownNonnegative(Number(value)))) { Alert.alert(t('common.error'), 'Enter known amounts for every nutrient, including explicit zero when appropriate.'); return; }
    const ing: Ingredient = {
      name: trimmedName,
      grams: Number(qaGrams),
      kcal: kcalNum,
      protein: Number(qaProtein),
      carbs: Number(qaCarbs),
      fat: Number(qaFat),
    };
    console.log('[RecipeEdit] Quick Add ingredient submitted:', ing.name, 'kcal:', ing.kcal);
    setIngredients(prev => [...prev, ing]);
    setQuickAddVisible(false);
    setQaName(''); setQaGrams(''); setQaKcal(''); setQaProtein(''); setQaCarbs(''); setQaFat('');
  };

  const removeIngredient = (index: number) => {
    console.log('[RecipeEdit] Remove ingredient pressed, index:', index);
    setIngredients(prev => prev.filter((_, i) => i !== index));
  };

  // ── Save changes ──
  const handleSave = async () => {
    console.log('[RecipeEdit] Save Changes pressed');
    if (!name.trim()) {
      Alert.alert(t('recipeEdit.required'), t('recipeEdit.enterRecipeName'));
      return;
    }
    if (ingredients.length === 0) {
      Alert.alert(t('recipeEdit.required'), t('recipeEdit.addAtLeastOneIngredient'));
      return;
    }

    if (!ingredients.every(i => [i.grams, i.kcal, i.protein, i.carbs, i.fat].every(knownNonnegative))) { Alert.alert(t('common.error'), 'Review all ingredient nutrition before saving.'); return; }
    setSaving(true);
    try {
      let thumbnailUrl: string | null = existingThumbnail;
      if (photoUri) {
        const uploaded = await uploadPhoto(photoUri);
        if (uploaded) thumbnailUrl = uploaded;
      }

      const ingredientsPayload = ingredients.map(i => ({
        name: i.name,
        amount: `${i.grams}g`,
        grams: i.grams,
        kcal: i.kcal,
        protein: i.protein,
        carbs: i.carbs,
        fat: i.fat,
        ...(knownNonnegative(i.fiber)?{fiber:i.fiber}:{}),
        ...(i.nutrition_snapshot?{nutrition_snapshot:nutritionForReuse(i.nutrition_snapshot)}:{}),
      }));

      const payload = {
        name: name.trim(),
        description: description.trim(),
        meal_type: mealType,
        cuisine: cuisine.trim() || 'Other',
        calories: Math.round(totalKcal),
        protein: Math.round(totalProtein),
        carbs: Math.round(totalCarbs),
        fat: Math.round(totalFat),
        ingredients: ingredientsPayload.length > 0 ? ingredientsPayload : null,
        instructions: instructions.trim() || null,
        thumbnail_url: thumbnailUrl,
      };

      const auth = await supabase.auth.getUser();
      if (auth.error || !auth.data.user) throw new Error('Account unavailable');
      console.log('[RecipeEdit] Updating recipe:', id, 'name:', payload.name);
      const { error } = await supabase
        .from('meal_recipes')
        .update(payload)
        .eq('id', id)
        .eq('created_by', auth.data.user.id)
        .select('id')
        .single();

      if (error) {
        console.error('[RecipeEdit] Error updating recipe:', error);
        Alert.alert(t('recipeEdit.errorTitle'), t('recipeEdit.failedToSave'));
        return;
      }

      console.log('[RecipeEdit] Recipe updated successfully');
      router.back();
    } catch (err: any) {
      console.error('[RecipeEdit] Unexpected error:', err);
      Alert.alert(t('recipeEdit.errorTitle'), t('recipeEdit.failedToSave'));
    } finally {
      setSaving(false);
    }
  };

  // ── Delete ──
  const handleDelete = () => {
    console.log('[RecipeEdit] Delete Recipe pressed');
    Alert.alert(
      t('recipeEdit.deleteRecipe'),
      t('recipeEdit.deleteConfirmMessage'),
      [
        { text: t('recipeEdit.cancel'), style: 'cancel' },
        {
          text: t('recipeEdit.delete'),
          style: 'destructive',
          onPress: async () => {
            console.log('[RecipeEdit] Confirming delete for recipe:', id);
            setDeleting(true);
            try {
              const { error } = await supabase
                .from('meal_recipes')
                .delete()
                .eq('id', id);

              if (error) {
                console.error('[RecipeEdit] Error deleting recipe:', error);
                Alert.alert(t('recipeEdit.errorTitle'), t('recipeEdit.failedToDelete'));
                return;
              }

              console.log('[RecipeEdit] Recipe deleted successfully');
              router.dismiss();
              router.dismiss();
            } catch (err: any) {
              console.error('[RecipeEdit] Unexpected error deleting:', err);
              Alert.alert(t('recipeEdit.errorTitle'), t('recipeEdit.failedToDelete'));
            } finally {
              setDeleting(false);
            }
          },
        },
      ]
    );
  };

  // ── Loading / error states ──
  if (loadingRecipe) {
    return (
      <View style={[styles.centered, { backgroundColor: bgColor }]}>
        <Stack.Screen options={{ title: t('recipeEdit.title'), headerBackTitle: t('recipeEdit.back') }} />
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={[styles.centered, { backgroundColor: bgColor }]}>
        <Stack.Screen options={{ title: t('recipeEdit.title'), headerBackTitle: t('recipeEdit.back') }} />
        <Text style={[styles.errorText, { color: colors.error }]}>{t(loadError)}</Text>
        <TouchableOpacity
          style={[styles.retryBtn, { backgroundColor: colors.primary }]}
          onPress={() => router.back()}
        >
          <Text style={styles.retryBtnText}>{t('recipeEdit.goBack')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const thumbnailSource = photoUri || existingThumbnail;

  return (
    <View style={{ flex: 1, backgroundColor: bgColor }}>
      <Stack.Screen
        options={{
          title: t('recipeEdit.title'),
          headerBackTitle: t('recipeEdit.back'),
          headerStyle: { backgroundColor: isDark ? colors.backgroundDark : colors.background },
          headerTintColor: textColor,
        }}
      />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={88}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Photo picker */}
          <TouchableOpacity
            style={[styles.photoPicker, { backgroundColor: cardBg, borderColor: cardBorder }]}
            onPress={handlePickPhoto}
            activeOpacity={0.8}
          >
            {thumbnailSource ? (
              <Image source={resolveImageSource(thumbnailSource)} style={styles.photoPreview} resizeMode="cover" />
            ) : (
              <View style={styles.photoPlaceholder}>
                <IconSymbol ios_icon_name="camera.fill" android_material_icon_name="camera-alt" size={32} color={secondaryColor} />
                <Text style={[styles.photoPlaceholderText, { color: secondaryColor }]}>{t('recipeEdit.addPhotoOptional')}</Text>
              </View>
            )}
          </TouchableOpacity>

          {/* Name */}
          <View style={styles.fieldGroup}>
            <FormLabel text={t('recipeEdit.recipeName')} required isDark={isDark} />
            <TextInput
              style={inputStyle}
              placeholder={t('recipeEdit.recipeNamePlaceholder')}
              placeholderTextColor={secondaryColor}
              value={name}
              onChangeText={setName}
              returnKeyType="next"
            />
          </View>

          {/* Description */}
          <View style={styles.fieldGroup}>
            <FormLabel text={t('recipeEdit.description')} isDark={isDark} />
            <TextInput
              style={[inputStyle, styles.textArea]}
              placeholder={t('recipeEdit.descriptionPlaceholder')}
              placeholderTextColor={secondaryColor}
              value={description}
              onChangeText={setDescription}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
            />
          </View>

          {/* Meal type */}
          <View style={styles.fieldGroup}>
            <FormLabel text={t('recipeEdit.mealType')} isDark={isDark} />
            <View style={styles.pillRow}>
              {MEAL_TYPE_OPTIONS.map((option) => {
                const isActive = mealType === option;
                const label = t(`recipeEdit.mealType_${option}`);
                return (
                  <TouchableOpacity
                    key={option}
                    style={[
                      styles.mealTypePill,
                      {
                        backgroundColor: isActive ? colors.primary : inputBg,
                        borderColor: isActive ? colors.primary : inputBorder,
                      },
                    ]}
                    onPress={() => {
                      console.log('[RecipeEdit] Meal type selected:', option);
                      setMealType(option);
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.mealTypePillText, { color: isActive ? '#fff' : secondaryColor }]}>
                      {label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Cuisine */}
          <View style={styles.fieldGroup}>
            <FormLabel text={t('recipeEdit.cuisine')} isDark={isDark} />
            <TextInput
              style={inputStyle}
              placeholder={t('recipeEdit.cuisinePlaceholder')}
              placeholderTextColor={secondaryColor}
              value={cuisine}
              onChangeText={setCuisine}
              returnKeyType="next"
            />
          </View>

          {/* Ingredients */}
          <View style={styles.fieldGroup}>
            <FormLabel text={t('recipeEdit.ingredients')} required isDark={isDark} />

            {ingredients.length > 0 && (
              <View style={[styles.totalsCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
                <Text style={[styles.totalsTitle, { color: textColor }]}>{t('recipeEdit.totals')}</Text>
                <View style={styles.totalsRow}>
                  <View style={styles.totalItem}>
                    <Text style={[styles.totalValue, { color: colors.calories }]}>{totalKcalDisplay}</Text>
                    <Text style={[styles.totalLabel, { color: secondaryColor }]}>{t('recipeEdit.kcal')}</Text>
                  </View>
                  <View style={styles.totalItem}>
                    <Text style={[styles.totalValue, { color: colors.protein }]}>{totalProteinDisplay}g</Text>
                    <Text style={[styles.totalLabel, { color: secondaryColor }]}>{t('recipeEdit.protein')}</Text>
                  </View>
                  <View style={styles.totalItem}>
                    <Text style={[styles.totalValue, { color: colors.carbs }]}>{totalCarbsDisplay}g</Text>
                    <Text style={[styles.totalLabel, { color: secondaryColor }]}>{t('recipeEdit.carbs')}</Text>
                  </View>
                  <View style={styles.totalItem}>
                    <Text style={[styles.totalValue, { color: colors.fats }]}>{totalFatDisplay}g</Text>
                    <Text style={[styles.totalLabel, { color: secondaryColor }]}>{t('recipeEdit.fat')}</Text>
                  </View>
                </View>
              </View>
            )}

            {ingredients.map((ing, idx) => {
              const ingKcal = String(Math.round(ing.kcal));
              const ingGrams = String(Math.round(ing.grams));
              const ingProtein = String(Math.round(ing.protein));
              const ingCarbs = String(Math.round(ing.carbs));
              const ingFat = String(Math.round(ing.fat));
              return (
                <View key={idx} style={[styles.ingredientRow, { backgroundColor: inputBg, borderColor: inputBorder }]}>
                  <View style={styles.ingredientInfo}>
                    <Text style={[styles.ingredientName, { color: textColor }]} numberOfLines={1}>{ing.name}</Text>
                    <Text style={[styles.ingredientMacros, { color: secondaryColor }]}>
                      {ingGrams}g
                      {'  ·  '}
                      {ingKcal}kcal
                      {'  ·  '}
                      <Text style={{ color: colors.protein }}>P{ingProtein}</Text>
                      {'  '}
                      <Text style={{ color: colors.carbs }}>C{ingCarbs}</Text>
                      {'  '}
                      <Text style={{ color: colors.fats }}>F{ingFat}</Text>
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={[styles.removeIngredientBtn, { backgroundColor: colors.error + '22' }]}
                    onPress={() => removeIngredient(idx)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <IconSymbol ios_icon_name="xmark" android_material_icon_name="close" size={14} color={colors.error} />
                  </TouchableOpacity>
                </View>
              );
            })}

            <View style={styles.pickerButtonsRow}>
              <TouchableOpacity
                style={[styles.pickerBtn, { backgroundColor: colors.primary + '18', borderColor: colors.primary }]}
                onPress={handleOpenLibrary}
                activeOpacity={0.7}
              >
                <IconSymbol ios_icon_name="magnifyingglass" android_material_icon_name="search" size={16} color={colors.primary} />
                <Text style={[styles.pickerBtnText, { color: colors.primary }]}>{t('recipeEdit.library')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.pickerBtn, { backgroundColor: colors.info + '18', borderColor: colors.info }]}
                onPress={handleOpenBarcode}
                activeOpacity={0.7}
              >
                <IconSymbol ios_icon_name="barcode.viewfinder" android_material_icon_name="qr-code-scanner" size={16} color={colors.info} />
                <Text style={[styles.pickerBtnText, { color: colors.info }]}>{t('recipeEdit.barcode')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.pickerBtn, { backgroundColor: colors.success + '18', borderColor: colors.success }]}
                onPress={handleOpenQuickAdd}
                activeOpacity={0.7}
              >
                <IconSymbol ios_icon_name="plus.circle" android_material_icon_name="add-circle-outline" size={16} color={colors.success} />
                <Text style={[styles.pickerBtnText, { color: colors.success }]}>{t('recipeEdit.quickAdd')}</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Instructions */}
          <View style={styles.fieldGroup}>
            <FormLabel text={t('recipeEdit.instructions')} isDark={isDark} />
            <TextInput
              style={[inputStyle, styles.instructionsArea]}
              placeholder={t('recipeEdit.instructionsPlaceholder')}
              placeholderTextColor={secondaryColor}
              value={instructions}
              onChangeText={setInstructions}
              multiline
              numberOfLines={6}
              textAlignVertical="top"
            />
          </View>

          {/* Save button */}
          <TouchableOpacity
            style={[styles.saveBtn, { backgroundColor: colors.primary, opacity: saving ? 0.7 : 1 }]}
            onPress={handleSave}
            disabled={saving}
            activeOpacity={0.85}
          >
            {saving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <>
                <IconSymbol ios_icon_name="checkmark" android_material_icon_name="check" size={20} color="#fff" />
                <Text style={styles.saveBtnText}>{t('recipeEdit.saveChanges')}</Text>
              </>
            )}
          </TouchableOpacity>

          {/* Delete button */}
          <TouchableOpacity
            style={[styles.deleteBtn, { opacity: deleting ? 0.7 : 1 }]}
            onPress={handleDelete}
            disabled={deleting}
            activeOpacity={0.85}
          >
            {deleting ? (
              <ActivityIndicator color={colors.error} />
            ) : (
              <>
                <IconSymbol ios_icon_name="trash" android_material_icon_name="delete" size={20} color={colors.error} />
                <Text style={[styles.deleteBtnText, { color: colors.error }]}>{t('recipeEdit.deleteRecipe')}</Text>
              </>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Quick Add Modal */}
      <Modal
        visible={quickAddVisible}
        transparent
        animationType="slide"
        onRequestClose={handleQuickAddCancel}
      >
        <View style={styles.modalOverlay}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.modalKAV}
          >
            <View style={[styles.modalSheet, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
              <Text style={[styles.modalTitle, { color: textColor }]}>{t('recipeEdit.quickAddTitle')}</Text>

              <View style={styles.modalField}>
                <Text style={[styles.modalLabel, { color: secondaryColor }]}>{t('recipeEdit.nameRequired')}</Text>
                <TextInput
                  style={[styles.modalInput, { backgroundColor: inputBg, borderColor: inputBorder, color: textColor }]}
                  placeholder={t('recipeEdit.namePlaceholder')}
                  placeholderTextColor={secondaryColor}
                  value={qaName}
                  onChangeText={setQaName}
                  returnKeyType="next"
                />
              </View>

              <View style={styles.modalField}>
                <Text style={[styles.modalLabel, { color: secondaryColor }]}>{t('recipeEdit.gramsOptional')}</Text>
                <TextInput
                  style={[styles.modalInput, { backgroundColor: inputBg, borderColor: inputBorder, color: textColor }]}
                  placeholder="0"
                  placeholderTextColor={secondaryColor}
                  value={qaGrams}
                  onChangeText={setQaGrams}
                  keyboardType="decimal-pad"
                  returnKeyType="next"
                />
              </View>

              <View style={styles.modalField}>
                <Text style={[styles.modalLabel, { color: secondaryColor }]}>{t('recipeEdit.caloriesRequired')}</Text>
                <TextInput
                  style={[styles.modalInput, { backgroundColor: inputBg, borderColor: inputBorder, color: textColor }]}
                  placeholder="0"
                  placeholderTextColor={secondaryColor}
                  value={qaKcal}
                  onChangeText={setQaKcal}
                  keyboardType="decimal-pad"
                  returnKeyType="next"
                />
              </View>

              <View style={styles.modalMacroRow}>
                <View style={[styles.modalField, { flex: 1 }]}>
                  <Text style={[styles.modalLabel, { color: colors.protein }]}>{t('recipeEdit.proteinG')}</Text>
                  <TextInput
                    style={[styles.modalInput, { backgroundColor: inputBg, borderColor: inputBorder, color: textColor }]}
                    placeholder="0"
                    placeholderTextColor={secondaryColor}
                    value={qaProtein}
                    onChangeText={setQaProtein}
                    keyboardType="decimal-pad"
                    returnKeyType="next"
                  />
                </View>
                <View style={[styles.modalField, { flex: 1 }]}>
                  <Text style={[styles.modalLabel, { color: colors.carbs }]}>{t('recipeEdit.carbsG')}</Text>
                  <TextInput
                    style={[styles.modalInput, { backgroundColor: inputBg, borderColor: inputBorder, color: textColor }]}
                    placeholder="0"
                    placeholderTextColor={secondaryColor}
                    value={qaCarbs}
                    onChangeText={setQaCarbs}
                    keyboardType="decimal-pad"
                    returnKeyType="next"
                  />
                </View>
                <View style={[styles.modalField, { flex: 1 }]}>
                  <Text style={[styles.modalLabel, { color: colors.fats }]}>{t('recipeEdit.fatG')}</Text>
                  <TextInput
                    style={[styles.modalInput, { backgroundColor: inputBg, borderColor: inputBorder, color: textColor }]}
                    placeholder="0"
                    placeholderTextColor={secondaryColor}
                    value={qaFat}
                    onChangeText={setQaFat}
                    keyboardType="decimal-pad"
                    returnKeyType="done"
                    onSubmitEditing={handleQuickAddSubmit}
                  />
                </View>
              </View>

              <View style={styles.modalButtons}>
                <TouchableOpacity
                  style={[styles.modalCancelBtn, { borderColor: inputBorder }]}
                  onPress={handleQuickAddCancel}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.modalCancelBtnText, { color: secondaryColor }]}>{t('recipeEdit.cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalAddBtn, { backgroundColor: colors.success }]}
                  onPress={handleQuickAddSubmit}
                  activeOpacity={0.85}
                >
                  <Text style={styles.modalAddBtnText}>{t('recipeEdit.addIngredient')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  errorText: { ...typography.body, textAlign: 'center', marginBottom: spacing.md },
  retryBtn: { paddingHorizontal: spacing.xl, paddingVertical: spacing.sm, borderRadius: borderRadius.md },
  retryBtnText: { color: '#fff', fontWeight: '600', fontSize: 15 },

  scrollContent: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: 60,
  },
  photoPicker: {
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: spacing.md,
    height: 160,
  },
  photoPreview: { width: '100%', height: '100%' },
  photoPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  photoPlaceholderText: { fontSize: 14, fontWeight: '500' },

  fieldGroup: { marginBottom: spacing.md },

  input: {
    borderRadius: borderRadius.md,
    borderWidth: 1,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    fontSize: 15,
  },
  textArea: {
    minHeight: 80,
    paddingTop: spacing.sm,
  },
  instructionsArea: {
    minHeight: 120,
    paddingTop: spacing.sm,
  },

  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  mealTypePill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: borderRadius.full,
    borderWidth: 1,
  },
  mealTypePillText: { fontSize: 13, fontWeight: '600' },

  totalsCard: {
    borderRadius: borderRadius.md,
    borderWidth: 1,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  totalsTitle: {
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: spacing.sm,
  },
  totalsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  totalItem: {
    alignItems: 'center',
    flex: 1,
  },
  totalValue: {
    fontSize: 16,
    fontWeight: '700',
  },
  totalLabel: {
    fontSize: 11,
    marginTop: 2,
  },

  ingredientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: borderRadius.md,
    borderWidth: 1,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.xs,
    gap: spacing.xs,
  },
  ingredientInfo: { flex: 1 },
  ingredientName: { fontSize: 14, fontWeight: '600', marginBottom: 2 },
  ingredientMacros: { fontSize: 12 },
  removeIngredientBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },

  pickerButtonsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  pickerBtn: {
    flex: 1,
    minWidth: 90,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    borderRadius: borderRadius.md,
    borderWidth: 1.5,
  },
  pickerBtnText: { fontSize: 13, fontWeight: '700' },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalKAV: { width: '100%' },
  modalSheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: spacing.md,
    textAlign: 'center',
  },
  modalField: {
    marginBottom: spacing.sm,
  },
  modalLabel: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  modalInput: {
    borderRadius: borderRadius.md,
    borderWidth: 1,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    fontSize: 15,
  },
  modalMacroRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: spacing.sm,
    borderRadius: borderRadius.md,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelBtnText: { fontSize: 15, fontWeight: '600' },
  modalAddBtn: {
    flex: 2,
    paddingVertical: spacing.sm,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalAddBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },

  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: borderRadius.lg,
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
  },
  saveBtnText: { color: '#fff', fontSize: 17, fontWeight: '700' },

  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: borderRadius.lg,
    paddingVertical: spacing.md,
    borderWidth: 1.5,
    borderColor: colors.error,
    marginBottom: spacing.md,
  },
  deleteBtnText: { fontSize: 17, fontWeight: '700' },
});
