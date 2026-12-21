import {colors} from '@/styles/commonStyles';

/** Align onboarding with the existing Planning surfaces. */
export function planningSurfacePalette(dark:boolean){
  return {
    background: dark ? colors.backgroundDark : colors.background,
    card: dark ? colors.cardDark : colors.card,
    text: dark ? colors.textDark : colors.text,
    secondaryText: dark ? colors.textSecondaryDark : '#626978',
    border: dark ? colors.borderDark : colors.cardBorder,
    action: dark ? '#89B8C4' : '#32636D',
    selected: dark ? '#253848' : '#E0ECF0',
    error: dark ? '#FFA4A8' : '#A52D38',
    onAction: dark ? colors.backgroundDark : '#FFFFFF',
  };
}
export type PlanningSurfacePalette=ReturnType<typeof planningSurfacePalette>;
