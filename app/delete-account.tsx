
import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, ActivityIndicator, Platform, Linking } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import { IconSymbol } from '@/components/IconSymbol';
import { TouchableOpacity } from 'react-native';
import { supabase } from '@/lib/supabase/client';
import { requestAccountErasure } from '@/lib/supabase/accountErasure';
import { clearOnboardingSession } from '@/utils/onboardingAnalytics';

const APPLE_SUBSCRIPTIONS_URL = 'https://apps.apple.com/account/subscriptions/';

export default function DeleteAccountScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [deleting, setDeleting] = useState(false);
  const insets = useSafeAreaInsets();

  const submitting = useRef(false);
  const [requestAccepted, setRequestAccepted] = useState(false);

  const submitRequest = async () => {
    if (submitting.current || requestAccepted) return;
    submitting.current = true;
    setDeleting(true);
    let accepted = false;
    try {
      await requestAccountErasure(() => supabase.functions.invoke('account-erasure', { body: {} }));
      accepted = true;
      setRequestAccepted(true);
    } catch {
      const title = t('common.error');
      const message = t('deleteAccount.requestNotConfirmed');
      if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(message);
      else Alert.alert(title, message);
    } finally {
      setDeleting(false);
      if (!accepted) submitting.current = false;
    }
  };

  const leaveAccount = async () => {
    await Promise.allSettled([
      clearOnboardingSession(),
      supabase.auth.signOut({ scope: 'local' }),
    ]);
    router.replace('/auth/welcome');
  };

  const openAppleSubscriptions = async () => {
    try {
      await Linking.openURL(APPLE_SUBSCRIPTIONS_URL);
    } catch {
      Alert.alert(t('common.error'), t('deleteAccount.warningFooter'));
    }
  };

  const handleDeleteAccount = () => {
    if (submitting.current || requestAccepted) return;
    const title = t('deleteAccount.confirmTitle');
    const message = t('deleteAccount.confirmBody');
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm(message)) void submitRequest();
      return;
    }
    Alert.alert(title, message, [
      { text: t('deleteAccount.cancel'), style: 'cancel' },
      { text: t('deleteAccount.delete'), style: 'destructive', onPress: () => void submitRequest() },
    ]);
  };

  if (requestAccepted) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]}>
        <View style={styles.scrollContent} accessibilityLiveRegion="polite">
          <Text style={[styles.infoTitle, { color: isDark ? colors.textDark : colors.text }]}>{t('deleteAccount.requestReceived')}</Text>
          <Text style={[styles.infoText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>{t('deleteAccount.requestReceivedMessage')}</Text>
          <TouchableOpacity style={[styles.deleteButton, { backgroundColor: colors.error, marginTop: spacing.lg }]} onPress={() => void leaveAccount()}>
            <Text style={styles.deleteButtonText}>{t('deleteAccount.returnToSignIn')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]} edges={['top']}>
      <View style={[styles.header, { paddingTop: insets.top }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <IconSymbol
            ios_icon_name="chevron.left"
            android_material_icon_name="arrow-back"
            size={24}
            color={isDark ? colors.textDark : colors.text}
          />
        </TouchableOpacity>
        <Text style={[styles.title, { color: isDark ? colors.textDark : colors.text }]}>
          {t('deleteAccount.title')}
        </Text>
        <View style={styles.placeholder} />
      </View>

      <ScrollView 
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.warningCard, { backgroundColor: isDark ? colors.cardDark : colors.card, borderColor: colors.error }]}>
          <IconSymbol
            ios_icon_name="exclamationmark.triangle.fill"
            android_material_icon_name="warning"
            size={48}
            color={colors.error}
          />
          <Text style={[styles.warningTitle, { color: colors.error }]}>
            {t('deleteAccount.warningTitle')}
          </Text>
          <Text style={[styles.warningText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {t('deleteAccount.warningIntro')}
          </Text>
          <View style={styles.listContainer}>
            <Text style={[styles.listItem, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {t('deleteAccount.listProfile')}
            </Text>
            <Text style={[styles.listItem, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {t('deleteAccount.listFoodLogs')}
            </Text>
            <Text style={[styles.listItem, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {t('deleteAccount.listWeight')}
            </Text>
            <Text style={[styles.listItem, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {t('deleteAccount.listGoals')}
            </Text>
          </View>
          <Text style={[styles.warningText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {t('deleteAccount.warningFooter')}
          </Text>
          {Platform.OS === 'ios' && (
            <TouchableOpacity
              accessibilityRole="link"
              onPress={() => void openAppleSubscriptions()}
              style={styles.subscriptionLink}
            >
              <Text style={[styles.subscriptionLinkText, { color: isDark ? colors.textDark : colors.text }]}>
                {t('subscription.manageSubscription')}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={[styles.infoCard, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
          <Text style={[styles.infoTitle, { color: isDark ? colors.textDark : colors.text }]}>
            {t('deleteAccount.needHelp')}
          </Text>
          <Text style={[styles.infoText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
            {t('deleteAccount.needHelpText')}
          </Text>
        </View>

        <TouchableOpacity
          style={[styles.deleteButton, { backgroundColor: colors.error }]}
          onPress={handleDeleteAccount}
          disabled={deleting}
        >
          {deleting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <React.Fragment>
              <IconSymbol
                ios_icon_name="trash.fill"
                android_material_icon_name="delete"
                size={20}
                color="#FFFFFF"
              />
              <Text style={styles.deleteButtonText}>{t('deleteAccount.deleteMyAccount')}</Text>
            </React.Fragment>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingTop: 0,
    paddingBottom: spacing.md,
  },
  backButton: {
    padding: spacing.xs,
  },
  title: {
    ...typography.h2,
    flex: 1,
    textAlign: 'center',
  },
  placeholder: {
    width: 40,
  },
  scrollContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xl,
  },
  warningCard: {
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    alignItems: 'center',
    marginBottom: spacing.md,
    borderWidth: 2,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.08)',
    elevation: 2,
  },
  warningTitle: {
    ...typography.h3,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    textAlign: 'center',
  },
  warningText: {
    ...typography.body,
    lineHeight: 22,
    marginBottom: spacing.md,
    textAlign: 'center',
  },
  subscriptionLink: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  subscriptionLinkText: {
    ...typography.body,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  listContainer: {
    alignSelf: 'stretch',
    marginBottom: spacing.md,
  },
  listItem: {
    ...typography.body,
    lineHeight: 24,
    marginBottom: spacing.xs,
  },
  infoCard: {
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    marginBottom: spacing.lg,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.08)',
    elevation: 2,
  },
  infoTitle: {
    ...typography.h3,
    marginBottom: spacing.sm,
  },
  infoText: {
    ...typography.body,
    lineHeight: 22,
  },
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
    borderRadius: borderRadius.md,
    gap: spacing.sm,
  },
  deleteButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 16,
  },
});
