import {colors} from '@/styles/commonStyles';

/** Align onboarding with the existing Planning surfaces. */
export function planningSurfacePalette(dark:boolean){
  return {
    background: dark ? colors.backgroundDark : colors.background,
    card: dark ? colors.cardDark : colors.card,
    text: dark ? colors.textDark : colors.text,
    secondaryText: dark ? colors.textSecondaryDark : colors.textSecondaryStrong,
    border: dark ? colors.borderDark : colors.cardBorder,
    action: dark ? colors.actionStrongDark : colors.actionStrong,
    selected: dark ? colors.actionSelectedDark : colors.actionSelected,
    error: dark ? colors.errorStrongDark : colors.errorStrong,
    onAction: dark ? colors.backgroundDark : colors.onAction,
  };
}
export type PlanningSurfacePalette=ReturnType<typeof planningSurfacePalette>;
