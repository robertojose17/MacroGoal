import { PartnerPasteReferral } from '@/components/PartnerPasteReferral';
import { getAndroidPartnerToken,queueNewSignupPartner,partnerInstallEnabled } from '@/utils/partnerInstallAttribution';
import type { PartnerInstallToken } from '@/utils/partnerInstallToken';

import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
  Image,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { authEntryDeadline } from '@/utils/authEntryDeadline';
import { normalizeSignupEmail, signupEmailLooksPlausible, signupFailureClass } from '@/utils/signupValidation';
import { supabase } from '@/lib/supabase/client';
import { trackEvent } from '@/utils/analytics';
import { trackOnboardingEvent } from '@/utils/onboardingAnalytics';
import * as Linking from 'expo-linking';
import { useTranslation } from 'react-i18next';

const BG_IMAGE = require('../../assets/images/3ce4e800-3062-4acc-9a7a-16575bc5185c.jpeg');


export default function SignUpScreen() {
  const router = useRouter();
  const { t } = useTranslation();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [emailIssue, setEmailIssue] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const scrollViewRef = useRef<ScrollView>(null);
  const emailInputRef = useRef<TextInput>(null);
  const confirmPasswordRef = useRef<View>(null);
  const screenTrackedRef = useRef(false);
  const authInFlight = useRef(false);
  const [partnerEnabled,setPartnerEnabled]=useState(false);
  useEffect(()=>{let live=true;if(Platform.OS==='ios')void partnerInstallEnabled().then(on=>{if(live)setPartnerEnabled(on)});return()=>{live=false};},[]);
  const [partnerToken,setPartnerToken]=useState<PartnerInstallToken|null>(null);
  const androidToken=useRef<PartnerInstallToken|null>(null);
  useEffect(()=>{if(Platform.OS==='android')void getAndroidPartnerToken().then(token=>{androidToken.current=token});},[]);

  useEffect(() => {
    if (screenTrackedRef.current) return;
    screenTrackedRef.current = true;
    console.log('[SignUp] Screen viewed');
    trackOnboardingEvent('auth_signup_screen_viewed');
  }, []);

  const handleSignUp = async () => {
    if (authInFlight.current) return;
    console.log('[SignUp] Button pressed — starting signup process');
    trackOnboardingEvent('auth_signup_attempted');

    const normalizedEmail = normalizeSignupEmail(email);
    if (!signupEmailLooksPlausible(normalizedEmail)) {
      setEmailIssue(true);
      emailInputRef.current?.focus();
      return;
    }
    setEmailIssue(false);

    if (!name || !password || !confirmPassword) {
      Alert.alert(t('common.error'), t('auth.fillAllFields'));
      return;
    }

    if (password !== confirmPassword) {
      Alert.alert(t('common.error'), t('auth.passwordsDoNotMatch'));
      return;
    }

    if (password.length < 6) {
      Alert.alert(t('common.error'), t('auth.passwordTooShort'));
      return;
    }

    authInFlight.current = true;
    setLoading(true);
    const signupPartner=Platform.OS==='ios'?partnerToken:null;

    try {
      console.log('[SignUp] Step 1: Creating auth user...');

      const redirectUrl = Linking.createURL('/auth/verify');
      console.log('[SignUp] Email verification redirect URL:', redirectUrl);

      const response = await authEntryDeadline(supabase.auth.signUp({
        email:normalizedEmail,
        password,
        options:{data:{name:name.trim()},emailRedirectTo:redirectUrl},
      }).finally(()=>{authInFlight.current=false;}),15000);
      if(!response){
        Alert.alert(t('auth.signUpFailed'),t('auth.signUpTakingLonger',{defaultValue:'Signup is taking longer than expected. Wait a moment before trying again.'}));
        return;
      }
      const {data:authData,error:authError}=response;

      if (authError) {
        const failure = signupFailureClass(authError);
        console.warn('[SignUp] Auth signup failed:', failure);
        Alert.alert(t('auth.signUpFailed'), t(failure === 'validation' ? 'auth.signupReviewFields' : 'auth.failedToCreateAccount'));
        setLoading(false);
        return;
      }

      if (!authData.user) {
        console.error('[SignUp] No user returned from signup');
        Alert.alert(t('auth.signUpFailed'), t('auth.failedToCreateAccount'));
        setLoading(false);
        return;
      }

      void trackEvent('account_created').catch(() => {});
      trackOnboardingEvent('auth_signup_completed', undefined, { userId: authData.user.id });

      // Owner comes from this exact signup response. Optional referral never blocks onboarding.
      if(Platform.OS==='ios'&&signupPartner)void queueNewSignupPartner(authData.user.id,signupPartner,'APP_STORE');
      if(Platform.OS==='android'){const owner=authData.user.id;void (async()=>{const token=androidToken.current||await getAndroidPartnerToken();if(token)await queueNewSignupPartner(owner,token,'PLAY_STORE')})();}
      const emailConfirmationRequired = !authData.session;

      if (emailConfirmationRequired) {
        console.log('[SignUp] ⚠️ Email confirmation required — no session returned');
        Alert.alert(
          t('auth.checkYourEmailTitle'),
          t('auth.checkYourEmailBody', { email: normalizedEmail }),
          [
            {
              text: t('auth.gotIt'),
              onPress: () => {
                console.log('[SignUp] User acknowledged email verification message');
                router.replace('/auth/login');
              },
            },
          ]
        );
        setLoading(false);
        return;
      }

      // The authenticated entry gate sends this owner to onboarding. It provisions and confirms the profile once.
    } catch (error: any) {
      console.warn('[SignUp] Unexpected sign up error');
      Alert.alert(t('common.error'), t('auth.unexpectedSignUpError'));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmPasswordFocus = () => {
    confirmPasswordRef.current?.measureLayout(
      scrollViewRef.current as any,
      (_x: number, y: number) => {
        scrollViewRef.current?.scrollTo({ y: y - 20, animated: true });
      },
      () => {}
    );
  };

  const handleGoToLogin = () => {
    console.log('[SignUp] Navigate to Log In tapped');
    trackOnboardingEvent('signup_login_link_tapped');
    router.replace('/auth/login');
  };

  return (
    <View style={styles.bg}>
      <Image
        source={BG_IMAGE}
        style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]}
        resizeMode="cover"
      />
      {/* Gradient overlay: transparent at top, solid black at bottom */}
      <LinearGradient
        colors={['transparent', 'transparent', 'rgba(0,0,0,0.6)', 'rgba(0,0,0,0.95)', '#000000']}
        locations={[0, 0.35, 0.55, 0.75, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />

      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 24}
        >
          <ScrollView
            ref={scrollViewRef}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* Glassmorphism card */}
            <View style={styles.cardWrapper}>
              <BlurView intensity={20} tint="dark" style={styles.blurCard}>
                <View style={styles.cardInner}>
                  <Text style={styles.cardTitle}>{t('auth.createAccount')}</Text>

                  <TextInput
                    style={styles.input}
                    placeholder={t('auth.firstNamePlaceholder')}
                    placeholderTextColor="rgba(255,255,255,0.5)"
                    autoCapitalize="words"
                    autoCorrect={false}
                    value={name}
                    onChangeText={setName}
                  />

                  <TextInput
                    ref={emailInputRef}
                    style={[styles.input, emailIssue && styles.invalidInput]}
                    placeholder={t('auth.emailAddress')}
                    placeholderTextColor="rgba(255,255,255,0.5)"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={email}
                    onChangeText={value => { setEmail(value); setEmailIssue(false); }}
                    accessibilityLabel={t('auth.emailAddress')}
                    accessibilityHint={emailIssue ? t('auth.signupEmailInvalid') : undefined}
                  />
                  {emailIssue && <Text style={styles.inputError} accessibilityLiveRegion="polite" accessibilityRole="alert">{t('auth.signupEmailInvalid')}</Text>}

                  <TextInput
                    style={styles.input}
                    placeholder={t('auth.passwordMinChars')}
                    placeholderTextColor="rgba(255,255,255,0.5)"
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={password}
                    onChangeText={setPassword}
                  />

                  <View ref={confirmPasswordRef}>
                    <TextInput
                      style={styles.input}
                      placeholder={t('auth.confirmPasswordPlaceholder')}
                      placeholderTextColor="rgba(255,255,255,0.5)"
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      onFocus={handleConfirmPasswordFocus}
                    />
                  </View>

                  {partnerEnabled?<PartnerPasteReferral value={partnerToken} onChange={setPartnerToken} disabled={loading} />:null}

                  <TouchableOpacity
                    style={[styles.ctaButton, loading && styles.ctaButtonDisabled]}
                    onPress={handleSignUp}
                    disabled={loading}
                    activeOpacity={0.85}
                  >
                    {loading ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.ctaButtonText}>{t('auth.getStarted')}</Text>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity onPress={handleGoToLogin} style={styles.secondaryWrapper}>
                    <Text style={styles.secondaryText}>
                      {t('auth.alreadyHaveAccount')}{' '}
                      <Text style={styles.secondaryLink}>{t('auth.logIn')}</Text>
                    </Text>
                  </TouchableOpacity>
                </View>
              </BlurView>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  bg: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  cardWrapper: {
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  blurCard: {
    borderRadius: 24,
  },
  cardInner: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    padding: 24,
    borderRadius: 24,
  },
  cardTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 20,
    textAlign: 'center',
  },
  input: {
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    fontSize: 16,
    color: '#FFFFFF',
    marginBottom: 12,
  },
  invalidInput: {
    borderColor: '#FF8A80',
  },
  inputError: {
    color: '#FFB4AB',
    fontSize: 13,
    marginTop: -6,
    marginBottom: 12,
  },
  ctaButton: {
    backgroundColor: '#4CAF50',
    borderRadius: 14,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#4CAF50',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.45,
    shadowRadius: 10,
    elevation: 8,
    marginTop: 4,
    marginBottom: 16,
  },
  ctaButtonDisabled: {
    opacity: 0.7,
  },
  ctaButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  secondaryWrapper: {
    alignItems: 'center',
  },
  secondaryText: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.6)',
    fontWeight: '400',
  },
  secondaryLink: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
});
