import React from 'react';
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FirstMealFoodAction } from '@/features/onboarding/firstMealOffer';
import { colors } from '@/styles/commonStyles';

type Props = {
  visible: boolean;
  onChoose: (action: FirstMealFoodAction) => void;
  onDismiss: () => void;
};

export default function FirstMealFoodPrompt({ visible, onChoose, onDismiss }: Props) {
  const { i18n } = useTranslation();
  const es = (i18n.resolvedLanguage || i18n.language || 'en').toLowerCase().startsWith('es');
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => onChoose('skip')} onDismiss={onDismiss}>
      <ScrollView contentContainerStyle={styles.backdrop} bounces={false}>
        <View style={styles.card} accessibilityViewIsModal>
          <Text accessibilityRole="header" style={styles.title}>{es ? 'Registra tu primera comida' : 'Log your first meal'}</Text>
          <Text style={styles.description}>{es ? 'Busca lo que comiste o escanea el código del empaque.' : 'Search for what you ate or scan the barcode on the package.'}</Text>
          <TouchableOpacity accessibilityRole="button" testID="first-meal-search" style={[styles.button, styles.primary]} onPress={() => onChoose('search')}>
            <Text style={[styles.label, styles.primaryLabel]}>{es ? 'Buscar alimento' : 'Search food'}</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" testID="first-meal-scan" style={[styles.button, styles.outline]} onPress={() => onChoose('scan')}>
            <Text style={styles.label}>{es ? 'Escanear código de barras' : 'Scan barcode'}</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" testID="first-meal-skip" style={styles.button} onPress={() => onChoose('skip')}>
            <Text style={styles.skip}>{es ? 'Ahora no' : 'Not now'}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: 'rgba(15,23,42,0.55)' },
  card: { width: '100%', maxWidth: 400, borderRadius: 22, padding: 22, backgroundColor: colors.card },
  title: { color: colors.text, fontWeight: '700', fontSize: 23, marginBottom: 8 },
  description: { color: colors.textSecondary, fontSize: 16, marginBottom: 18 },
  button: { minHeight: 48, justifyContent: 'center', alignItems: 'center', padding: 12, borderRadius: 12, marginTop: 6 },
  primary: { backgroundColor: colors.primary },
  outline: { borderColor: colors.primary, borderWidth: 1 },
  label: { color: colors.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  primaryLabel: { color: '#fff' },
  skip: { color: colors.textSecondary, fontSize: 16, fontWeight: '600', textAlign: 'center' },
});
