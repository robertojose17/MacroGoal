
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { IconSymbol } from '@/components/IconSymbol';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing, typography } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import { supabase } from '@/lib/supabase/client';
import * as Linking from 'expo-linking';

export default function VerifyScreen() {
  const router = useRouter();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { t } = useTranslation();
  const [status, setStatus] = useState<'verifying' | 'success' | 'error'>('verifying');
  const [message, setMessage] = useState('');

  useEffect(() => {
    setMessage(t('auth.verifying'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let active=true, handling=false;
    let exitTimer: ReturnType<typeof setTimeout> | undefined;
    const rejectLink = () => {
      if(!active) return;
      setStatus('error'); setMessage(t('auth.failedToVerify'));
      exitTimer=setTimeout(()=>{if(active)router.replace('/auth/login');},3000);
    };
    const handleDeepLink = async ({url:raw}:{url:string}) => {
      if (!active || handling) return;
      try {
        const url=new URL(raw);
        if (!(url.pathname.replace(/^\//,'')==='auth/verify' || (url.hostname==='auth' && url.pathname==='/verify'))) return;
        handling=true;
        const fragment=new URLSearchParams(url.hash.slice(1));
        const param=(name:string)=>url.searchParams.get(name) ?? fragment.get(name);
        if (param('error_description')) return rejectLink();
        const access_token=param('access_token'),refresh_token=param('refresh_token'),code=param('code');
        if (!code && (!access_token || !refresh_token)) return rejectLink();
        const response=code ? await supabase.auth.exchangeCodeForSession(code)
          : await supabase.auth.setSession({access_token:access_token!,refresh_token:refresh_token!});
        if(!active)return;
        if(response.error || !response.data.session?.user.id) return rejectLink();
        setStatus('success');
        setMessage(t('auth.emailVerifiedCompleteProfile'));
        // The root makes the one owner-scoped entry decision after SIGNED_IN.
      } catch { rejectLink(); }
    };
    const subscription = Linking.addEventListener('url', handleDeepLink);

    // Check if app was opened via deep link
    Linking.getInitialURL().then((url) => {
      if (url) {
        handleDeepLink({ url });
      } else {
        console.log('[Verify] No initial URL, waiting for deep link...');
      }
    });

    return () => {
      console.log('[Verify] Cleaning up deep link listener');
      active=false;
      if(exitTimer) clearTimeout(exitTimer);
      subscription.remove();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  return (
    <SafeAreaView 
      style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]}
      edges={['top', 'bottom']}
    >
      <View style={styles.content}>
        {status === 'verifying' && (
          <>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={[styles.message, { color: isDark ? colors.textDark : colors.text }]}>
              {message}
            </Text>
          </>
        )}
        
        {status === 'success' && (
          <>
            <View style={styles.successIcon}>
              <IconSymbol ios_icon_name="checkmark.circle.fill" android_material_icon_name="check_circle" size={48} color="#22C55E" />
            </View>
            <Text style={[styles.message, { color: isDark ? colors.textDark : colors.text }]}>
              {message}
            </Text>
          </>
        )}
        
        {status === 'error' && (
          <>
            <View style={styles.errorIcon}>
              <IconSymbol ios_icon_name="xmark.circle.fill" android_material_icon_name="cancel" size={48} color="#EF4444" />
            </View>
            <Text style={[styles.message, { color: isDark ? colors.textDark : colors.text }]}>
              {message}
            </Text>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
  },
  message: {
    ...typography.h3,
    textAlign: 'center',
    marginTop: spacing.xl,
  },
  successIcon: {
    marginBottom: spacing.md,
  },
  successEmoji: {
    fontSize: 64,
  },
  errorIcon: {
    marginBottom: spacing.md,
  },
  errorEmoji: {
    fontSize: 64,
  },
});
