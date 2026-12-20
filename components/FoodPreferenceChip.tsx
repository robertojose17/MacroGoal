import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import type { PlanningSurfacePalette } from '@/utils/planningSurfaceTheme';

type Props = {
  label: string;
  selected: boolean;
  disabled?: boolean;
  palette: PlanningSurfacePalette;
  onPress: () => void;
};

export default function FoodPreferenceChip({label,selected,disabled=false,palette,onPress}: Props) {
  const checked = selected && !disabled;
  return (
    <TouchableOpacity
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{checked,disabled}}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      style={[
        styles.chip,
        {
          backgroundColor: disabled ? palette.background : checked ? palette.selected : palette.card,
          borderColor: checked ? palette.action : palette.border,
        },
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.label,{color: disabled ? palette.secondaryText : checked ? palette.action : palette.text}]}>
        {checked ? '✓ ' : ''}{label}
      </Text>
    </TouchableOpacity>
  );
}

const styles=StyleSheet.create({
  chip:{minHeight:44,minWidth:44,maxWidth:'100%',justifyContent:'center',paddingHorizontal:14,paddingVertical:8,borderRadius:20,borderWidth:1},
  disabled:{borderStyle:'dashed'},
  label:{fontSize:14,fontWeight:'600'},
});
