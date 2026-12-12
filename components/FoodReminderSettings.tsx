import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Linking, Modal, Platform, Pressable, ScrollView,
  StyleSheet, Switch, Text, TextInput, View,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useTranslation } from 'react-i18next';

import { IconSymbol } from '@/components/IconSymbol';
import { useNotifications } from '@/contexts/NotificationContext';
import { colors } from '@/styles/commonStyles';
import {
  DEFAULT_FOOD_REMINDER_ENABLED,
  DEFAULT_FOOD_REMINDER_MINUTE,
  initializeFoodReminderPreference,
  foodReminderTimeInput,
  parseFoodReminderTime,
  readFoodReminderPreference,
  reminderMinuteFromPicker,
  reminderPickerDate,
  saveFoodReminderPreference,
  type FoodReminderPreference,
} from '@/utils/foodReminderPreferences';

/** Mount keyed by the active owner. Device permission is always a separate action. */
export function FoodReminderSettings({ userId, isDark }: { userId: string; isDark: boolean }) {
  const { t, i18n } = useTranslation();
  const { hasPermission, permissionDenied, loading: notificationLoading, isWeb, requestPermission } = useNotifications();
  const [open, setOpen] = useState(false);
  const [base, setBase] = useState<FoodReminderPreference | null>(null);
  const [enabled, setEnabled] = useState(DEFAULT_FOOD_REMINDER_ENABLED);
  const [localMinute, setLocalMinute] = useState(DEFAULT_FOOD_REMINDER_MINUTE);
  const [timeText, setTimeText] = useState(foodReminderTimeInput(DEFAULT_FOOD_REMINDER_MINUTE));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<'read' | 'save' | 'time' | 'permission' | null>(null);
  const operation = useRef(0);
  const savingRef = useRef(false);

  const foreground = isDark ? colors.textDark : colors.text;
  const muted = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const surface = isDark ? colors.cardDark : colors.card;
  const panelColor = isDark ? '#1C1C1E' : '#FFFFFF';
  const inputColor = isDark ? '#2C2C2E' : '#F2F2F7';

  useEffect(() => () => { operation.current += 1; }, []);

  const close = useCallback(() => {
    if (savingRef.current) return;
    operation.current += 1;
    setOpen(false);
    setPickerOpen(false);
  }, []);

  // Match the Dashboard info dialog, including Escape on web before the fade completes.
  useLayoutEffect(() => {
    if (!open || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener('keydown', onEscape, true);
    return () => document.removeEventListener('keydown', onEscape, true);
  }, [open, close]);

  const load = async () => {
    const current = ++operation.current;
    setBase(null);
    setReading(true);
    setError(null);
    try {
      const preference = Platform.OS === 'web'
        ? await readFoodReminderPreference(userId)
        : await initializeFoodReminderPreference(userId, () => operation.current === current);
      if (operation.current !== current) return;
      setBase(preference);
      setEnabled(preference.enabled);
      setLocalMinute(preference.localMinute);
      setTimeText(foodReminderTimeInput(preference.localMinute));
    } catch {
      if (operation.current === current) setError('read');
    } finally {
      if (operation.current === current) setReading(false);
    }
  };

  const save = async () => {
    if (!base || savingRef.current) return;
    const minute = Platform.OS === 'web' ? parseFoodReminderTime(timeText) : localMinute;
    if (minute === null) { setError('time'); return; }
    if (enabled === base.enabled && minute === base.localMinute) {
      close();
      return;
    }
    const current = ++operation.current;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const preference = await saveFoodReminderPreference(userId, { enabled, localMinute: minute }, base.timeZone);
      if (operation.current !== current) return;
      setBase(preference);
      setEnabled(preference.enabled);
      setLocalMinute(preference.localMinute);
      setTimeText(foodReminderTimeInput(preference.localMinute));
      setPickerOpen(false);
      // Keep permission instructions in view if push is not allowed on this phone.
      if (!(preference.enabled && !isWeb && !hasPermission)) setOpen(false);
    } catch {
      if (operation.current === current) setError('save');
    } finally {
      savingRef.current = false;
      if (operation.current === current) setSaving(false);
    }
  };

  const allowDeviceNotifications = async () => {
    try {
      if (permissionDenied) await Linking.openSettings();
      else await requestPermission();
    } catch {
      setError('permission');
    }
  };

  const timeLabel = new Intl.DateTimeFormat(i18n.language.startsWith('es') ? 'es-US' : 'en-US', {
    timeZone: 'UTC', hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(reminderPickerDate(localMinute));

  return (
    <View style={[styles.section, { backgroundColor: surface }]}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: foreground }]}>{t('foodReminder.section')}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={styles.settingRow}
        onPress={() => { setOpen(true); void load(); }}
      >
        <IconSymbol ios_icon_name="bell" android_material_icon_name="notifications-none" size={20} color={colors.primary} />
        <Text style={[styles.settingTitle, { color: foreground }]}>{t('foodReminder.title')}</Text>
        <IconSymbol ios_icon_name="info.circle" android_material_icon_name="info-outline" size={20} color={muted} />
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={close} />
          <View accessibilityViewIsModal style={[styles.panel, { backgroundColor: panelColor }]}>
            <View style={styles.heading}>
              <Text accessibilityRole="header" style={[styles.headingTitle, { color: foreground }]}>{t('foodReminder.title')}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={t('foodReminder.close')} onPress={close}
                disabled={saving} style={[styles.close, { backgroundColor: inputColor }]}>
                <Text style={{ fontSize: 18, color: muted }}>✕</Text>
              </Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
              <Text style={[styles.explanation, { color: foreground }]}>{t('foodReminder.description')}</Text>
              {reading ? <ActivityIndicator accessibilityLabel={t('foodReminder.loading')} color={colors.primary} /> : null}
              {base ? <>
                <View style={styles.controlRow}>
                  <Text style={[styles.controlLabel, { color: foreground }]}>{t('foodReminder.enable')}</Text>
                  <Switch
                    accessibilityLabel={t('foodReminder.enable')}
                    value={enabled}
                    disabled={saving}
                    onValueChange={setEnabled}
                    trackColor={{ true: colors.primary }}
                  />
                </View>
                {Platform.OS === 'web' ? (
                  <View style={styles.controlRow}>
                    <Text style={[styles.controlLabel, { color: foreground }]}>{t('foodReminder.time')}</Text>
                    <TextInput accessibilityLabel={t('foodReminder.time24h')} value={timeText}
                      placeholder="19:00" maxLength={5} onChangeText={setTimeText} editable={!saving}
                      style={[styles.timeInput, { color: foreground, backgroundColor: inputColor }]} />
                  </View>
                ) : (
                  <>
                    <Pressable accessibilityRole="button" accessibilityState={{ expanded: pickerOpen }} disabled={saving}
                      onPress={() => setPickerOpen((value) => !value)} style={styles.controlRow}>
                      <Text style={[styles.controlLabel, { color: foreground }]}>{t('foodReminder.time')}</Text>
                      <Text style={{ color: colors.primary, fontWeight: '600' }}>{timeLabel}</Text>
                    </Pressable>
                    {pickerOpen && (
                      <DateTimePicker
                        value={reminderPickerDate(localMinute)}
                        mode="time"
                        timeZoneName="UTC"
                        display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                        themeVariant={isDark ? 'dark' : 'light'}
                        disabled={saving}
                        onChange={(event, date) => {
                          if (Platform.OS === 'android') setPickerOpen(false);
                          if (event.type === 'set' && date && !savingRef.current) setLocalMinute(reminderMinuteFromPicker(date));
                        }}
                      />
                    )}
                  </>
                )}
                {enabled && !hasPermission && !notificationLoading && !isWeb && (
                  <View style={styles.permission}>
                    <Text style={[styles.explanation, { color: muted }]}>{t('foodReminder.permissionInfo')}</Text>
                    <Pressable accessibilityRole="button" onPress={() => { void allowDeviceNotifications(); }}>
                      <Text style={styles.link}>{t(permissionDenied ? 'foodReminder.deviceSettings' : 'foodReminder.allowOnPhone')}</Text>
                    </Pressable>
                  </View>
                )}
              </> : null}
              {error && (
                <Text accessibilityRole="alert" style={[styles.explanation, { color: foreground }]}>
                  {t(error === 'read' ? 'foodReminder.loadError' : error === 'time' ? 'foodReminder.timeError' :
                    error === 'permission' ? 'foodReminder.permissionError' : 'foodReminder.saveError')}
                </Text>
              )}
              {error === 'read' && (
                <Pressable accessibilityRole="button" onPress={() => { void load(); }} style={styles.retry}>
                  <Text style={styles.link}>{t('foodReminder.retry')}</Text>
                </Pressable>
              )}
              {base && (
                <Pressable accessibilityRole="button" accessibilityState={{ disabled: saving }} disabled={saving}
                  onPress={() => { void save(); }} style={[styles.save, { opacity: saving ? 0.65 : 1 }]}>
                  {saving ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.saveLabel}>{t('foodReminder.save')}</Text>}
                </Pressable>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginBottom: 16, paddingHorizontal: 16, paddingTop: 16, borderRadius: 16 },
  sectionTitle: { fontSize: 17, fontWeight: '700', marginBottom: 4 },
  settingRow: { minHeight: 54, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
  settingTitle: { flex: 1, fontSize: 16, fontWeight: '500' },
  backdrop: { flex: 1, padding: 24, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.45)' },
  panel: { borderRadius: 20, padding: 24, width: '100%', maxWidth: 380, maxHeight: '85%', elevation: 10,
    shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.25, shadowRadius: 20 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 12 },
  headingTitle: { flex: 1, fontSize: 18, fontWeight: '700' },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  body: { gap: 12, paddingBottom: 4 },
  explanation: { fontSize: 15, lineHeight: 22 },
  controlRow: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 12 },
  controlLabel: { flex: 1, fontSize: 15, fontWeight: '600' },
  timeInput: { minWidth: 74, minHeight: 44, padding: 8, borderRadius: 10, textAlign: 'center', fontSize: 15 },
  permission: { gap: 8 },
  link: { color: colors.primary, fontSize: 15, fontWeight: '600', paddingVertical: 6 },
  retry: { minHeight: 44, justifyContent: 'center' },
  save: { minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 12, backgroundColor: colors.primary },
  saveLabel: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
});
