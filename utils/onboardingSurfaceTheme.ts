import { planningSurfacePalette, type PlanningSurfacePalette } from './planningSurfaceTheme';

// Match the approved native onboarding (black surfaces and the original green).
export const iphoneOnboardingPalette: PlanningSurfacePalette = {
  background: '#0A0A0A',
  card: '#161616',
  text: '#FFFFFF',
  secondaryText: '#B9B9B9',
  border: '#373737',
  action: '#4CAF50',
  selected: '#19341C',
  error: '#FF8B8B',
  onAction: '#0A0A0A',
};

export function usesNativeOnboarding(platform: string): boolean {
  return platform === 'ios' || platform === 'android';
}

export function onboardingSurfacePalette(platform: string, dark: boolean): PlanningSurfacePalette {
  return usesNativeOnboarding(platform) ? iphoneOnboardingPalette : planningSurfacePalette(dark);
}
