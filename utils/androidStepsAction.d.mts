import type { StepsResult } from './healthKit';
export type AndroidStepsActionResult = 'saved' | 'cancelled' | 'needsAccess' | 'noData' | 'unreadable';
export function syncAndroidStepsFromAction(options: {
  read: (date: Date) => Promise<StepsResult | undefined>;
  ask: (date: Date) => Promise<StepsResult | undefined>;
  save: (steps: number, day: string) => Promise<unknown>;
  dayKey: (date: Date) => string;
  isCurrent: () => boolean;
  now?: () => Date;
}): Promise<AndroidStepsActionResult>;
