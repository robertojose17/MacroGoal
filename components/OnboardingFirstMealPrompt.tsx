import React, { useEffect } from 'react';
import { BackHandler, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { IconSymbol } from '@/components/IconSymbol';
import { colors } from '@/styles/commonStyles';

type Props = { onLog: () => void; onSkip: () => void };

export default function OnboardingFirstMealPrompt({ onLog, onSkip }: Props) {
  const { i18n } = useTranslation();
  const spanish = (i18n.resolvedLanguage || i18n.language || 'en').startsWith('es');
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onSkip();
      return true;
    });
    return () => subscription.remove();
  }, [onSkip]);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen} accessibilityViewIsModal>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.content}>
          <View style={styles.icon} accessible={false}>
            <IconSymbol ios_icon_name="fork.knife.circle.fill" android_material_icon_name="restaurant" size={52} color={colors.primary} />
          </View>
          <Text accessibilityRole="header" style={styles.title}>
            {spanish ? '¿Qué comiste hoy?' : 'What did you eat today?'}
          </Text>
          <Text style={styles.description}>
            {spanish ? 'Empieza con lo último que comiste.' : 'Start with the last thing you ate.'}
          </Text>
          <TouchableOpacity testID="onboarding-log-first-meal" accessibilityRole="button" style={styles.primary} onPress={onLog}>
            <Text style={styles.primaryText}>{spanish ? 'Registra tu primera comida' : 'Log your first meal'}</Text>
          </TouchableOpacity>
          <TouchableOpacity testID="onboarding-skip-first-meal" accessibilityRole="button" style={styles.secondary} onPress={onSkip}>
            <Text style={styles.secondaryText}>{spanish ? 'Ahora no' : 'Not now'}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.background, zIndex: 10 },
  scroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  content: { width: '100%', maxWidth: 420, alignItems: 'center' },
  icon: { marginBottom: 20 },
  title: { fontSize: 28, fontWeight: '700', textAlign: 'center', color: colors.text, marginBottom: 8 },
  description: { fontSize: 17, textAlign: 'center', color: colors.textSecondary, marginBottom: 28 },
  primary: { alignSelf: 'stretch', minHeight: 52, borderRadius: 14, padding: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '700', textAlign: 'center' },
  secondary: { minHeight: 48, padding: 12, marginTop: 4, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { fontSize: 16, fontWeight: '600', color: colors.textSecondary },
});
