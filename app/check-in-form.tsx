import { parseWeightInput, weightToKg, weightFromKg, weightDisplayUnit } from '@/utils/weightUnits';
import { getAppLocale } from '@/lib/localization';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Platform,
  Alert,
  ActivityIndicator,
  Image,
  Modal,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSteps } from '@/hooks/useSteps';
import { verifiedDeviceStepTotal } from '@/utils/dashboardCheckIn';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import { IconSymbol } from '@/components/IconSymbol';
import { supabase, SUPABASE_PROJECT_URL } from '@/lib/supabase/client';
import CalendarDatePicker from '@/components/CalendarDatePicker';
import { moveCheckInMetric } from '@/utils/trackersApi';
import { emitJourneyWeightChanged } from '@/utils/goalChangeEvents';
import type { Database } from '@/lib/supabase/types';
import { toLocalDateString } from '@/utils/dateUtils';
import * as ImagePicker from 'expo-image-picker';
import { autoShareWeightMilestone } from '@/utils/autoShareAchievements';
import { useTranslation } from 'react-i18next';
import { invalidatePIECache } from '@/hooks/useProgressIntelligence';

type CheckInType = 'weight' | 'steps' | 'gym';
type CheckInUpdate = Database['public']['Tables']['check_ins']['Update'];

export default function CheckInFormScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { t } = useTranslation();

  const checkInType = (params.type as CheckInType) || 'weight';
  const checkInId = params.checkInId as string | undefined;
  const isEditing = !!checkInId;

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [user, setUser] = useState<any>(null);
  
  // Form fields
  const [date, setDate] = useState(new Date());
  const source = useRef<{date:string;notes:string;goal:string;displayedWeight:string}|null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  
  // Weight fields
  const [weight, setWeight] = useState('');
  
  // Steps fields
  const [steps, setSteps] = useState('');
  const [stepsGoal, setStepsGoal] = useState('');
  const { steps: liveSteps, permission: stepsPermission, loading: stepsLoading, refresh: refreshSteps, requestPermission: requestStepsPermission } = useSteps();
  
  // Gym fields
  const [wentToGym, setWentToGym] = useState(true);
  
  // Common
  const [notes, setNotes] = useState('');

  // Photo
  const [selectedPhotoUri, setSelectedPhotoUri] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Post-save photo modal
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [pendingCheckInId, setPendingCheckInId] = useState<string | null>(null);

  const loadCheckInData = useCallback(async (userWithPrefs: any) => {
    if (!checkInId) return;
    
    try {
      const { data, error } = await supabase
        .from('check_ins')
        .select('*')
        .eq('id', checkInId)
        .eq('user_id', userWithPrefs.id)
        .single();

      if (error) {
        console.error('[CheckInForm] Error loading check-in:', error);
        Alert.alert(t('common.error'), t('checkInForm.failedToLoad'));
        router.back();
        return;
      }

      console.log('[CheckInForm] 📥 Loaded check-in data:', data);

      // Parse date correctly from database (stored as YYYY-MM-DD)
      const [year, month, day] = data.date.split('-').map(Number);
      const localDate = new Date(year, month - 1, day, 12, 0, 0);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date) || localDate.getFullYear() !== year || localDate.getMonth() !== month - 1 || localDate.getDate() !== day) throw new Error('Invalid check-in date');
      console.log('[CheckInForm] 📅 Parsed date:', data.date, '→', localDate.toLocaleDateString(getAppLocale()));
      source.current={date:data.date,notes:data.notes??'',goal:data.steps_goal?.toString()??'',displayedWeight:''};
      setDate(localDate);
      
      // Weight is ALWAYS stored in kg in the database
      // Convert canonical kg to the selected display unit
      if (data.weight) {
        const weightInKg = data.weight;
        console.log('[CheckInForm] ⚖️ Weight from DB (always kg):', weightInKg);
        const lbs = weightFromKg(weightInKg, weightDisplayUnit(userWithPrefs.preferred_units));
        console.log('[CheckInForm] Weight display:', lbs, userWithPrefs.preferred_units);
        const displayed=String(Number(lbs.toFixed(2)));
        source.current.displayedWeight=displayed;
        setWeight(displayed);
      }
      
      setSteps(data.steps?.toString() || '');
      setStepsGoal(data.steps_goal?.toString() || '');
      setWentToGym(data.went_to_gym || false);
      setNotes(data.notes || '');
    } catch (error) {
      console.error('[CheckInForm] Error in loadCheckInData:', error);
      Alert.alert(t('common.error'), t('checkInForm.failedToLoad'));
      router.back();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkInId, router]);

  const loadDefaultStepsGoal = useCallback(async (userId: string) => {
    try {
      // Try to get the most recent steps goal
      const { data } = await supabase
        .from('check_ins')
        .select('steps_goal')
        .eq('user_id', userId)
        .not('steps_goal', 'is', null)
        .order('date', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (data?.steps_goal) {
        setStepsGoal(data.steps_goal.toString());
      } else {
        // Default to 10,000 steps
        setStepsGoal('10000');
      }
    } catch (error) {
      console.error('[CheckInForm] Error loading default steps goal:', error);
    }
  }, []);

  const initializeForm = useCallback(async () => {
    try {
      setLoading(true);
      
      // Load user data first
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser) {
        setLoading(false);
        return;
      }

      const { data: userData } = await supabase
        .from('users')
        .select('preferred_units')
        .eq('id', authUser.id)
        .maybeSingle();

      const userWithPrefs = { ...authUser, ...userData };
      setUser(userWithPrefs);

      console.log('[CheckInForm] 👤 User loaded with preferred_units:', userData?.preferred_units);

      // Then load check-in data if editing
      if (isEditing) {
        await loadCheckInData(userWithPrefs);
      } else if (checkInType === 'steps') {
        await loadDefaultStepsGoal(authUser.id);
      }
    } catch (error) {
      console.error('[CheckInForm] Error in initializeForm:', error);
    } finally {
      setLoading(false);
    }
  }, [isEditing, checkInType, loadCheckInData, loadDefaultStepsGoal]);

  useEffect(() => {
    initializeForm();
  }, [initializeForm]);

  // Auto-fill steps from HealthKit when in steps check-in mode (not editing)
  useEffect(() => {
    if (checkInType === 'steps' && !isEditing && liveSteps !== null) {
      console.log('[CheckInForm] Auto-filling steps from HealthKit:', liveSteps);
      setSteps(liveSteps.toString());
    }
  }, [liveSteps, checkInType, isEditing]);

  // When entering steps check-in, automatically request permission once.
  const hasRequestedRef = useRef(false);
  const androidConnectionBusy = useRef(false);
  const connectOrRefreshAndroid = async () => {
    if (androidConnectionBusy.current) return;
    androidConnectionBusy.current = true;
    try {
      const result = stepsPermission === 'granted' ? await refreshSteps() : await requestStepsPermission();
      if (!result || (result.available && result.permission === 'granted' && result.error))
        Alert.alert(t('androidSteps.title'),t('androidSteps.readError'));
    } finally { androidConnectionBusy.current = false; }
  };
  useEffect(() => {
    if (Platform.OS === 'android' || checkInType !== 'steps' || isEditing) return;
    if (stepsPermission !== 'not_determined') return;
    if (hasRequestedRef.current) return;
    hasRequestedRef.current = true;
    console.log('[CheckInForm] auto-requesting HealthKit steps permission');
    requestStepsPermission();
  }, [checkInType, isEditing, stepsPermission, requestStepsPermission]);

  const handleSave = async () => {
    console.log('[CheckInForm] Save button pressed — type:', checkInType, 'isEditing:', isEditing);
    try {
      setSaving(true);

      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser || !user?.id || authUser.id !== user.id) {
        Alert.alert(t('common.error'), t('common.loggedIn'));
        return;
      }

      // Validate based on check-in type
      if (checkInType === 'weight' && !weight) {
        Alert.alert(t('checkInForm.missingWeight'), t('checkInForm.pleaseEnterWeight'));
        setSaving(false);
        return;
      }
      const dateString = toLocalDateString(date);
      const prior = source.current;
      if (isEditing && !prior) throw Error('checkin_source_changed');

      // Never relabel today's device total as a historical measurement.
      let stepsValue = isEditing ? (steps === '' ? null : Number(steps))
        : dateString === toLocalDateString() ? liveSteps : null;
      if (checkInType === 'steps' && Platform.OS === 'android' && !isEditing) {
        if (dateString !== toLocalDateString()) {
          Alert.alert(t('androidSteps.title'),t('androidSteps.currentDayOnly'));
          return;
        }
        const fresh = await refreshSteps(date);
        if (dateString !== toLocalDateString()) {
          Alert.alert(t('androidSteps.title'),t('androidSteps.currentDayOnly'));
          return;
        }
        stepsValue = verifiedDeviceStepTotal(fresh);
        if (stepsValue === null) {
          const reason = fresh?.available && fresh.permission !== 'granted' ? 'androidSteps.settingsHelp'
            : fresh?.permission === 'granted' && fresh.steps === 0 ? 'androidSteps.noData' : 'androidSteps.readError';
          Alert.alert(t('androidSteps.title'),t(reason));
          return;
        }
      }
      if (checkInType==='steps' &&
          (stepsValue===null || !Number.isSafeInteger(stepsValue) || stepsValue<0 || stepsValue>50000)) {
        Alert.alert(t('checkInForm.stepsNotAvailable'),t('checkInForm.stepsNotAvailableMsg'));
        return;
      }
      const patch:CheckInUpdate={updated_at:new Date().toISOString()};
      if (isEditing ? notes !== prior?.notes : notes !== '') patch.notes=notes || null;
      if (checkInType==='weight') {
        const input=parseWeightInput(weight);
        if(!Number.isFinite(input)) {
          Alert.alert(t('tracker.invalidValue'),t('tracker.invalidValueMsg'));
          return;
        }
        if(!prior || weight!==prior.displayedWeight) patch.weight=weightToKg(input,weightDisplayUnit(user.preferred_units));
      } else if (checkInType==='steps') {
        patch.steps=stepsValue;
        if(!isEditing || stepsGoal!==prior?.goal) {
          const goal=stepsGoal.trim()==='' ? null : Number(stepsGoal);
          if(goal!==null && (!Number.isSafeInteger(goal) || goal<0 || goal>50000)) {
            Alert.alert(t('tracker.invalidValue'),t('tracker.invalidValueMsg'));
            return;
          }
          patch.steps_goal=goal;
        }
      } else {
        patch.went_to_gym=wentToGym;
      }

      let savedCheckInId:string;
      if (checkInId && prior && prior.date!==dateString) {
        // Notes and goals belong to their day, not the individual measurement.
        if(patch.notes!==undefined || patch.steps_goal!==undefined || patch.went_to_gym===false) {
          Alert.alert(t('common.error'),t('tracker.saveBeforeMovingCheckIn', {
            defaultValue: getAppLocale().toLowerCase().startsWith('es')
              ? 'Guarda los otros cambios en la fecha original antes de mover el registro.'
              : 'Save your other changes on the original date before moving this entry.',
          }));
          return;
        }
        savedCheckInId=await moveCheckInMetric(authUser.id,checkInId,prior.date,dateString,checkInType,
          patch.weight ?? patch.steps ?? undefined);
      } else {
        const columns='id,user_id,date,weight,steps,went_to_gym' as const;
        const write= supabase.from('check_ins');
        let result;
        if(checkInId && prior) {
          result=await write.update(patch).eq('id',checkInId).eq('user_id',authUser.id).eq('date',prior.date)
            .select(columns).single();
        } else {
          const {data:existing,error}=await write.select(columns).eq('user_id',authUser.id).eq('date',dateString).maybeSingle();
          if(error) throw error;
          if(existing) {
            const update=write.update(patch).eq('id',existing.id).eq('user_id',authUser.id).eq('date',dateString);
            if(checkInType==='gym') update.not('went_to_gym','is',true);
            else update.is(checkInType,null);
            result=await update.select(columns).maybeSingle();
            if(!result.error && !result.data) throw Error('checkin_date_conflict');
          } else {
            result=await write.insert({...patch,user_id:authUser.id,date:dateString}).select(columns).single();
          }
        }
        const {data,error}=result;
        if(error?.code==='23505') throw Error('checkin_date_conflict');
        if(error || !data || data.date!==dateString || data.user_id!==authUser.id) throw error ?? Error('checkin_unconfirmed');
        savedCheckInId=data.id;
      }

      if (checkInType==='weight') {
        invalidatePIECache(authUser.id);
        emitJourneyWeightChanged(authUser.id);
        void autoShareWeightMilestone();
      }

      if (!isEditing && checkInType === 'weight' && savedCheckInId) {
        console.log('[CheckInForm] Showing post-save photo modal for check-in:', savedCheckInId);
        setPendingCheckInId(savedCheckInId);
        setShowPhotoModal(true);
        return;
      }

      Alert.alert(
        t('common.success'),
        isEditing ? t('checkInForm.checkInUpdated') : t('checkInForm.checkInSaved'),
        [{ text: t('common.ok'), onPress: () => router.back() }],
      );
    } catch (error) {
      if(error instanceof Error && error.message==='checkin_date_conflict') {
        Alert.alert(t('tracker.dateConflict'),t('tracker.dateConflictMsg'));
        return;
      }
      console.error('[CheckInForm] Error in handleSave:', error);
      Alert.alert(t('common.error'), t('common.unexpectedError'));
    } finally {
      setSaving(false);
    }
  };

  const handlePickPhoto = async (source: 'library' | 'camera') => {
    console.log('[CheckInForm] Photo picker opened — source:', source);
    try {
      let result: ImagePicker.ImagePickerResult;
      if (source === 'camera') {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert(t('checkInForm.permissionRequired'), t('checkInForm.cameraPermissionMessage'));
          return;
        }
        result = await ImagePicker.launchCameraAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          allowsEditing: true,
          aspect: [1, 1],
          quality: 0.8,
        });
      } else {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert(t('checkInForm.permissionRequired'), t('checkInForm.libraryPermissionMessage'));
          return;
        }
        result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          allowsEditing: true,
          aspect: [1, 1],
          quality: 0.8,
        });
      }

      if (!result.canceled && result.assets.length > 0) {
        const uri = result.assets[0].uri;
        console.log('[CheckInForm] Photo selected:', uri);
        setSelectedPhotoUri(uri);
      }
    } catch (err) {
      console.error('[CheckInForm] Error picking photo:', err);
      Alert.alert(t('common.error'), t('checkInForm.failedToSelectPhoto'));
    }
  };

  const handleAddPhotoPress = () => {
    console.log('[CheckInForm] Add photo button pressed');
    Alert.alert(t('checkInForm.addProgressPhoto'), t('checkInForm.chooseSource'), [
      { text: t('checkInForm.takePhoto'), onPress: () => handlePickPhoto('camera') },
      { text: t('checkInForm.chooseFromLibrary'), onPress: () => handlePickPhoto('library') },
      { text: t('checkInForm.cancel'), style: 'cancel' },
    ]);
  };

  const handleModalPickPhoto = async (source: 'library' | 'camera') => {
    console.log('[CheckInForm] Modal photo picker — source:', source);
    await handlePickPhoto(source);
  };

  const handleModalUploadAndFinish = async (photoUri: string) => {
    if (!pendingCheckInId) {
      console.warn('[CheckInForm] handleModalUploadAndFinish called without pendingCheckInId');
      setShowPhotoModal(false);
      Alert.alert(t('common.success'), t('checkInForm.checkInSaved'), [{ text: t('common.ok'), onPress: () => router.back() }]);
      return;
    }
    console.log('[CheckInForm] Modal: uploading photo for check-in:', pendingCheckInId);
    setUploadingPhoto(true);
    try {
      await uploadPhoto(pendingCheckInId, photoUri);
      console.log('[CheckInForm] ✅ Modal photo uploaded successfully');
      setShowPhotoModal(false);
      setSelectedPhotoUri(null);
      Alert.alert(t('common.success'), t('checkInForm.checkInSavedWithPhoto'), [{ text: t('common.ok'), onPress: () => router.back() }]);
    } catch (err) {
      console.error('[CheckInForm] Modal photo upload failed:', err);
      setShowPhotoModal(false);
      setSelectedPhotoUri(null);
      Alert.alert(
        t('checkInForm.photoUploadFailed'),
        t('checkInForm.photoUploadFailedMsg'),
        [{ text: t('common.ok'), onPress: () => router.back() }],
      );
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleModalSkip = () => {
    console.log('[CheckInForm] Photo modal skipped');
    setShowPhotoModal(false);
    setPendingCheckInId(null);
    Alert.alert(t('common.success'), t('checkInForm.checkInSaved'), [{ text: t('common.ok'), onPress: () => router.back() }]);
  };

  // When the photo modal is open and a photo gets selected, auto-trigger upload
  const showPhotoModalRef = useRef(false);
  showPhotoModalRef.current = showPhotoModal;
  const pendingCheckInIdRef = useRef<string | null>(null);
  pendingCheckInIdRef.current = pendingCheckInId;
  useEffect(() => {
    if (!showPhotoModalRef.current || !selectedPhotoUri) return;
    handleModalUploadAndFinish(selectedPhotoUri);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPhotoUri]);

  const uploadPhoto = async (checkInId: string, imageUri: string): Promise<void> => {
    console.log('[CheckInForm] Starting photo upload for check-in:', checkInId);
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      throw new Error('No session available for photo upload');
    }

    const baseUrl = `${SUPABASE_PROJECT_URL}/functions/v1/check-in-photos`;

    // Step 1: Get signed upload URL
    console.log('[CheckInForm] Requesting upload URL from edge function');
    const urlResponse = await fetch(`${baseUrl}/upload-url`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file_name: 'photo.jpg', content_type: 'image/jpeg' }),
    });

    if (!urlResponse.ok) {
      const text = await urlResponse.text();
      throw new Error(`Failed to get upload URL: ${urlResponse.status} ${text}`);
    }

    const { upload_url, storage_path, public_url } = await urlResponse.json();
    console.log('[CheckInForm] Got upload URL, storage_path:', storage_path);

    // Step 2: Upload image binary
    console.log('[CheckInForm] Uploading image binary to storage');
    const imageResponse = await fetch(imageUri);
    const blob = await imageResponse.blob();
    const putResponse = await fetch(upload_url, {
      method: 'PUT',
      body: blob,
      headers: { 'Content-Type': 'image/jpeg' },
    });

    if (!putResponse.ok) {
      const text = await putResponse.text();
      throw new Error(`Failed to upload image: ${putResponse.status} ${text}`);
    }
    console.log('[CheckInForm] Image uploaded successfully');

    // Step 3: Save photo record
    console.log('[CheckInForm] Saving photo record to database');
    const saveResponse = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ check_in_id: checkInId, photo_url: public_url, storage_path }),
    });

    if (!saveResponse.ok) {
      const text = await saveResponse.text();
      throw new Error(`Failed to save photo record: ${saveResponse.status} ${text}`);
    }
    console.log('[CheckInForm] Photo record saved successfully');
  };

  const getWeightUnit = () => user?.preferred_units === 'metric' ? 'kg' : 'lbs';

  const handleDateSelect = (selectedDate: Date) => {
    console.log('[CheckInForm] 📅 Date selected from calendar:', selectedDate.toLocaleDateString(getAppLocale()));
    setDate(selectedDate);
  };

  if (loading) {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]}
        edges={['top']}
      >
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: isDark ? colors.textDark : colors.text }]}>
            {t('common.loading')}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: isDark ? colors.backgroundDark : colors.background }]}
      edges={['top']}
    >
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: isDark ? colors.borderDark : colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <IconSymbol
            ios_icon_name="chevron.left"
            android_material_icon_name="arrow-back"
            size={24}
            color={isDark ? colors.textDark : colors.text}
          />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: isDark ? colors.textDark : colors.text }]}>
          {isEditing ? t('checkInForm.editCheckIn') : t('checkInForm.newCheckIn')}
        </Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Date - Using Calendar Date Picker */}
        <View style={[styles.card, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
          <Text style={[styles.label, { color: isDark ? colors.textDark : colors.text }]}>{t('checkInForm.date')}</Text>
          <TouchableOpacity
            style={[
              styles.dateButton,
              {
                backgroundColor: isDark ? colors.backgroundDark : colors.background,
                borderColor: isDark ? colors.borderDark : colors.border,
              },
            ]}
            onPress={() => {
              console.log('[CheckInForm] Date picker opened');
              setShowDatePicker(true);
            }}
          >
            <IconSymbol
              ios_icon_name="calendar"
              android_material_icon_name="calendar-today"
              size={20}
              color={colors.primary}
            />
            <Text style={[styles.dateText, { color: isDark ? colors.textDark : colors.text }]}>
              {date.toLocaleDateString(getAppLocale(), { month: 'long', day: 'numeric', year: 'numeric' })}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Weight Fields */}
        {checkInType === 'weight' && (
          <View style={[styles.card, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
            <Text style={[styles.label, { color: isDark ? colors.textDark : colors.text }]}>
              {t('checkInForm.weightLabel', { unit: getWeightUnit() })}
            </Text>
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: isDark ? colors.backgroundDark : colors.background,
                  borderColor: isDark ? colors.borderDark : colors.border,
                  color: isDark ? colors.textDark : colors.text,
                },
              ]}
              placeholder={t('checkInForm.enterWeightPlaceholder', { unit: getWeightUnit() })}
              placeholderTextColor={isDark ? colors.textSecondaryDark : colors.textSecondary}
              value={weight}
              onChangeText={setWeight}
              keyboardType="decimal-pad"
            />
          </View>
        )}

        {/* Steps Fields */}
        {checkInType === 'steps' && (
          <View style={[styles.card, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
            <Text style={[styles.label, { color: isDark ? colors.textDark : colors.text }]}>{isEditing ? t('checkInForm.stepsLogged', { defaultValue: getAppLocale().toLowerCase().startsWith('es') ? 'Pasos registrados' : 'Recorded steps' }) : t('checkInForm.stepsToday')}</Text>
            <View
              style={[
                styles.stepsDisplayCard,
                {
                  backgroundColor: isDark ? colors.backgroundDark : colors.background,
                  borderColor: isDark ? colors.borderDark : colors.border,
                },
              ]}
            >
              <View style={styles.stepsIconCircle}>
                <IconSymbol
                  ios_icon_name="figure.walk"
                  android_material_icon_name="directions_walk"
                  size={26}
                  color={colors.primary}
                />
              </View>
              <View style={styles.stepsTextColumn}>
                {isEditing ? (
                  <Text style={[styles.stepsValue, { color: isDark ? colors.textDark : colors.text }]}>{steps === '' ? '—' : Number(steps).toLocaleString(getAppLocale())}</Text>
                ) : stepsLoading && liveSteps === null ? (
                  <Text style={[styles.stepsValue, { color: isDark ? colors.textDark : colors.text }]}>
                    {t('common.loading')}
                  </Text>
                ) : Platform.OS === 'android' && liveSteps === 0 ? (
                  <Text style={[styles.stepsSubtitle,{color:isDark ? colors.textSecondaryDark : colors.textSecondary}]}>
                    {t('androidSteps.noData')}
                  </Text>
                ) : liveSteps !== null ? (
                  <>
                    <Text style={[styles.stepsValue, { color: isDark ? colors.textDark : colors.text }]}>
                      {liveSteps.toLocaleString(getAppLocale())}
                    </Text>
                    <Text style={[styles.stepsSubtitle, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                      {Platform.OS === 'ios' ? t('checkInForm.fromAppleHealth') : t('checkInForm.fromHealthConnect')}
                    </Text>
                  </>
                ) : stepsPermission === 'denied' ? (
                  <>
                    <Text style={[styles.stepsValue, { color: isDark ? colors.textDark : colors.text }]}>
                      {t('checkInForm.healthAccessDenied')}
                    </Text>
                    <Text style={[styles.stepsSubtitle, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                      {t(Platform.OS === 'android' ? 'androidSteps.settingsHelp' : 'checkInForm.healthAccessDeniedMsg')}
                    </Text>
                    {Platform.OS === 'android' && (
                      <TouchableOpacity onPress={connectOrRefreshAndroid}
                        style={[styles.connectHealthButton,{backgroundColor:colors.primary}]} activeOpacity={0.7}>
                        <Text style={styles.connectHealthButtonText}>{t('androidSteps.connect')}</Text>
                      </TouchableOpacity>
                    )}
                  </>
                ) : (
                  <>
                    <Text style={[styles.stepsValue, { color: isDark ? colors.textDark : colors.text }]}>
                      {t(Platform.OS === 'android' ? 'androidSteps.connect' : 'checkInForm.connectAppleHealth')}
                    </Text>
                    <Text style={[styles.stepsSubtitle, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                      {t(Platform.OS === 'android' ? 'androidSteps.connectHelp' : 'checkInForm.tapBelowToShare')}
                    </Text>
                    <TouchableOpacity
                      onPress={async () => {
                        console.log('[CheckInForm] Tapped connect health');
                        if (Platform.OS === 'android') await connectOrRefreshAndroid();
                        else await requestStepsPermission();
                      }}
                      style={[styles.connectHealthButton, { backgroundColor: colors.primary }]}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.connectHealthButtonText}>{t('common.connect')}</Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
              {!isEditing && (
              <TouchableOpacity
                style={styles.stepsRefreshButton}
                onPress={() => {
                  console.log('[CheckInForm] Manual steps refresh tapped');
                  if (Platform.OS === 'android') void connectOrRefreshAndroid();
                  else refreshSteps();
                }}
                activeOpacity={0.7}
              >
                <IconSymbol
                  ios_icon_name="arrow.clockwise"
                  android_material_icon_name="refresh"
                  size={18}
                  color={colors.primary}
                />
              </TouchableOpacity>
              )}
            </View>

            <Text style={[styles.label, { color: isDark ? colors.textDark : colors.text, marginTop: spacing.md }]}>
              {t('checkInForm.stepsGoal')}
            </Text>
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: isDark ? colors.backgroundDark : colors.background,
                  borderColor: isDark ? colors.borderDark : colors.border,
                  color: isDark ? colors.textDark : colors.text,
                },
              ]}
              placeholder={t('checkInForm.stepsGoalPlaceholder')}
              placeholderTextColor={isDark ? colors.textSecondaryDark : colors.textSecondary}
              value={stepsGoal}
              onChangeText={setStepsGoal}
              keyboardType="number-pad"
            />
          </View>
        )}

        {/* Gym Fields */}
        {checkInType === 'gym' && (
          <View style={[styles.card, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
            <TouchableOpacity
              style={styles.toggleRow}
              onPress={() => {
                console.log('[CheckInForm] Gym toggle pressed — new value:', !wentToGym);
                setWentToGym(!wentToGym);
              }}
              activeOpacity={0.7}
            >
              <View style={styles.toggleLeft}>
                <IconSymbol
                  ios_icon_name="dumbbell.fill"
                  android_material_icon_name="fitness_center"
                  size={24}
                  color={wentToGym ? colors.success : (isDark ? colors.textSecondaryDark : colors.textSecondary)}
                />
                <Text style={[styles.toggleLabel, { color: isDark ? colors.textDark : colors.text }]}>
                  {t('checkInForm.wentToGymToday')}
                </Text>
              </View>
              <View
                style={[
                  styles.toggle,
                  {
                    backgroundColor: wentToGym ? colors.success : (isDark ? colors.borderDark : colors.border),
                  },
                ]}
              >
                <View
                  style={[
                    styles.toggleThumb,
                    {
                      transform: [{ translateX: wentToGym ? 20 : 0 }],
                    },
                  ]}
                />
              </View>
            </TouchableOpacity>
          </View>
        )}

        {/* Notes */}
        <View style={[styles.card, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
          <Text style={[styles.label, { color: isDark ? colors.textDark : colors.text }]}>{t('checkInForm.notesOptional')}</Text>
          <TextInput
            style={[
              styles.textArea,
              {
                backgroundColor: isDark ? colors.backgroundDark : colors.background,
                borderColor: isDark ? colors.borderDark : colors.border,
                color: isDark ? colors.textDark : colors.text,
              },
            ]}
            placeholder={t('checkInForm.notesPlaceholderAdd')}
            placeholderTextColor={isDark ? colors.textSecondaryDark : colors.textSecondary}
            value={notes}
            onChangeText={setNotes}
            multiline
            numberOfLines={4}
            textAlignVertical="top"
          />
        </View>

        {/* Save Button */}
        <TouchableOpacity
          style={[styles.saveButton, { backgroundColor: colors.primary }]}
          onPress={handleSave}
          disabled={saving}
          activeOpacity={0.8}
        >
          {saving ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.saveButtonText}>
              {isEditing ? t('checkInForm.updateCheckIn') : t('checkInForm.saveCheckIn')}
            </Text>
          )}
        </TouchableOpacity>

        <View style={styles.bottomSpacer} />
      </ScrollView>

      {/* Calendar Date Picker Modal */}
      <CalendarDatePicker
        visible={showDatePicker}
        onClose={() => setShowDatePicker(false)}
        onSelectDate={handleDateSelect}
        initialDate={date}
        maxDate={new Date()}
        title={t('checkInForm.selectDate')}
      />

      {/* Post-Save Progress Photo Modal */}
      <Modal
        visible={showPhotoModal}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={handleModalSkip}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: isDark ? colors.cardDark : colors.card }]}>
            {/* Icon */}
            <View style={styles.modalIconCircle}>
              <IconSymbol
                ios_icon_name="camera.fill"
                android_material_icon_name="photo-camera"
                size={28}
                color={colors.primary}
              />
            </View>

            {/* Title */}
            <Text style={[styles.modalTitle, { color: isDark ? colors.textDark : colors.text }]}>
              {t('checkInForm.addProgressPhoto')}
            </Text>
            <Text style={[styles.modalSubtitle, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {t('checkInForm.trackTransformation')}
            </Text>

            {/* Buttons */}
            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={[styles.modalActionButton, { backgroundColor: colors.primary, opacity: uploadingPhoto ? 0.6 : 1 }]}
                onPress={() => {
                  console.log('[CheckInForm] Modal: Take a Photo tapped');
                  handleModalPickPhoto('camera');
                }}
                disabled={uploadingPhoto}
                activeOpacity={0.85}
              >
                {uploadingPhoto ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <IconSymbol
                    ios_icon_name="camera"
                    android_material_icon_name="photo-camera"
                    size={20}
                    color="#FFFFFF"
                  />
                )}
                <Text style={styles.modalActionButtonText}>
                  {t('checkInForm.takePhoto')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalActionButton, { backgroundColor: colors.primary, opacity: uploadingPhoto ? 0.6 : 1 }]}
                onPress={() => {
                  console.log('[CheckInForm] Modal: Choose from Library tapped');
                  handleModalPickPhoto('library');
                }}
                disabled={uploadingPhoto}
                activeOpacity={0.85}
              >
                {uploadingPhoto ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <IconSymbol
                    ios_icon_name="photo.on.rectangle"
                    android_material_icon_name="photo_library"
                    size={20}
                    color="#FFFFFF"
                  />
                )}
                <Text style={styles.modalActionButtonText}>
                  {t('checkInForm.chooseFromLibrary')}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Skip */}
            <TouchableOpacity
              onPress={handleModalSkip}
              disabled={uploadingPhoto}
              activeOpacity={0.7}
              style={styles.modalSkipButton}
            >
              <Text style={[styles.modalSkipText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                {t('checkInForm.skipForNow')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  loadingText: {
    ...typography.body,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingTop: Platform.OS === 'android' ? spacing.lg : 0,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
  },
  backButton: {
    padding: spacing.xs,
  },
  headerTitle: {
    ...typography.h3,
    flex: 1,
    textAlign: 'center',
  },
  scrollContent: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: 120,
  },
  card: {
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.08)',
    elevation: 2,
  },
  label: {
    ...typography.bodyBold,
    marginBottom: spacing.sm,
  },
  input: {
    borderWidth: 1,
    borderRadius: borderRadius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    fontSize: 16,
  },
  dateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: borderRadius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  dateText: {
    ...typography.body,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  toggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  toggleLabel: {
    ...typography.body,
  },
  toggle: {
    width: 48,
    height: 28,
    borderRadius: 14,
    padding: 2,
    justifyContent: 'center',
  },
  toggleThumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
  },
  textArea: {
    borderWidth: 1,
    borderRadius: borderRadius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    fontSize: 16,
    minHeight: 100,
  },
  saveButton: {
    borderRadius: borderRadius.lg,
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.md,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.15)',
    elevation: 3,
  },
  saveButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  bottomSpacer: {
    height: 40,
  },
  addPhotoButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: borderRadius.md,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.md,
  },
  addPhotoText: {
    fontSize: 15,
    fontWeight: '600',
  },
  photoPreviewContainer: {
    position: 'relative',
    borderRadius: borderRadius.md,
    overflow: 'hidden',
  },
  photoPreview: {
    width: '100%',
    height: 200,
    borderRadius: borderRadius.md,
  },
  removePhotoButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-start',
    marginTop: spacing.sm,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: borderRadius.sm,
    borderWidth: 1,
  },
  removePhotoText: {
    fontSize: 13,
    fontWeight: '500',
  },
  uploadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: borderRadius.md,
  },
  uploadingText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  stepsDisplayCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: borderRadius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    gap: spacing.md,
  },
  stepsIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary + '18',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepsTextColumn: {
    flex: 1,
    gap: 2,
  },
  stepsValue: {
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  stepsSubtitle: {
    fontSize: 12,
    fontWeight: '500',
  },
  stepsRefreshButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary + '15',
  },
  connectHealthButton: {
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: borderRadius.md,
    alignSelf: 'flex-start',
  },
  connectHealthButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  modalCard: {
    width: '100%',
    borderRadius: borderRadius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    boxShadow: '0px 8px 24px rgba(0, 0, 0, 0.2)',
    elevation: 8,
  },
  modalIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.primary + '18',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  modalTitle: {
    ...typography.h3,
    textAlign: 'center',
    marginBottom: spacing.xs,
  },
  modalSubtitle: {
    ...typography.caption,
    textAlign: 'center',
    marginBottom: spacing.xl,
  },
  modalButtons: {
    width: '100%',
    gap: spacing.sm,
  },
  modalActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: borderRadius.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    width: '100%',
  },
  modalActionButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  modalSkipButton: {
    marginTop: spacing.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  modalSkipText: {
    fontSize: 14,
    fontWeight: '500',
  },
});


