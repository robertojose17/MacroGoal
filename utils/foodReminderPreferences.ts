import { supabase } from '@/lib/supabase/client';

export const DEFAULT_FOOD_REMINDER_MINUTE = 19 * 60;

export type FoodReminderPreference = {
  enabled: boolean;
  localMinute: number;
  timeZone: string | null;
};

const TABLE = 'food_reminder_preferences';
const FIELDS = 'enabled, local_minute, time_zone';

export function isFoodReminderMinute(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value < 24 * 60;
}

export function deviceFoodReminderTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

export function reminderPickerDate(localMinute: number): Date {
  // Use a fixed UTC date for the time picker/formatter so DST cannot
  // silently turn a chosen wall time such as 02:30 into a different time.
  return new Date(Date.UTC(2026, 0, 15, 0, localMinute));
}

export function reminderMinuteFromPicker(date: Date): number {
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

export function parseFoodReminderTime(raw: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const hours = Number(match[1]), minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

export function foodReminderTimeInput(localMinute: number): string {
  const hours = String(Math.floor(localMinute / 60)).padStart(2, '0');
  return hours + ':' + String(localMinute % 60).padStart(2, '0');
}

function fromRow(row: { enabled: boolean; local_minute: number; time_zone: string }): FoodReminderPreference {
  if (typeof row.enabled !== 'boolean' || !isFoodReminderMinute(row.local_minute) || !row.time_zone) {
    throw new Error('Invalid food reminder preference');
  }
  return { enabled: row.enabled, localMinute: row.local_minute, timeZone: row.time_zone };
}

export async function readFoodReminderPreference(userId: string): Promise<FoodReminderPreference> {
  if (!userId) throw new Error('Missing food reminder owner');
  const { data, error } = await supabase.from(TABLE).select(FIELDS).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (data) return fromRow(data);
  return { enabled: false, localMinute: DEFAULT_FOOD_REMINDER_MINUTE, timeZone: null };
}

export async function saveFoodReminderPreference(
  userId: string,
  preference: Pick<FoodReminderPreference, 'enabled' | 'localMinute'>,
  previousZone: string | null,
): Promise<FoodReminderPreference> {
  const timeZone = preference.enabled
    ? deviceFoodReminderTimeZone()
    : previousZone ?? deviceFoodReminderTimeZone();
  if (!userId || !timeZone || typeof preference.enabled !== 'boolean' || !isFoodReminderMinute(preference.localMinute)) {
    throw new Error('Invalid food reminder preference');
  }
  const { data, error } = await supabase.from(TABLE).upsert({
    user_id: userId,
    enabled: preference.enabled,
    local_minute: preference.localMinute,
    time_zone: timeZone,
  }, { onConflict: 'user_id' }).select(FIELDS).single();
  if (error) throw error;
  if (!data) throw new Error('Could not confirm food reminder preference');
  return fromRow(data);
}
