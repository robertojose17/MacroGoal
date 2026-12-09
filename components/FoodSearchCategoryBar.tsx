import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { SearchCategory } from '@/utils/foodSearchHybrid';

const CATEGORIES = ['generic', 'barcode', 'restaurant'] as const;

export default function FoodSearchCategoryBar({ query, value, onChange }: {
  query: string;
  value: SearchCategory;
  onChange: (category: SearchCategory) => void;
}) {
  const { t } = useTranslation();
  // Focus or a keyboard opening is not a search. Do not reserve space for hidden filters.
  if (query.trim().length === 0) return null;
  return (
    <View style={styles.filters}>
      {CATEGORIES.map(category => {
        const selected = category === value;
        const label = t('foodSearch.categories.' + category);
        return (
          <TouchableOpacity
            key={category}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={label}
            testID={'food-search-category-' + category}
            style={[styles.pill, selected && styles.selected]}
            activeOpacity={0.8}
            onPress={() => { if (!selected) onChange(category); }}
          >
            <Text style={[styles.label, selected && styles.selectedLabel]}>{label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  pill: { flexGrow: 1, minHeight: 44, borderRadius: 24, backgroundColor: '#EDF0F5',
    paddingHorizontal: 8, paddingVertical: 5, justifyContent: 'center', alignItems: 'center' },
  selected: { backgroundColor: '#0758D6' },
  label: { fontSize: 12, fontWeight: '700', color: '#141E37', textAlign: 'center' },
  selectedLabel: { color: '#FFFFFF' },
});
