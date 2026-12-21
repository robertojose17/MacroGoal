import { planningSurfacePalette, type PlanningSurfacePalette } from './planningSurfaceTheme';

// Match the pre-673 iPhone onboarding (black surfaces and the original green).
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

export function onboardingSurfacePalette(platform: string, dark: boolean): PlanningSurfacePalette {
  return platform === 'ios' ? iphoneOnboardingPalette : planningSurfacePalette(dark);
}
