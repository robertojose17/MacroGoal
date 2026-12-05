import React, { type ReactNode } from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { useTranslation } from 'react-i18next';
import { IconSymbol } from '@/components/IconSymbol';
import { spacing, borderRadius } from '@/styles/commonStyles';

export default function NutritionDisclosure({open,toggle,background,textColor,children}: {
  open: boolean; toggle: () => void; background: string; textColor: string; children?: ReactNode;
}) {
  const {t} = useTranslation();
  return <>
    <TouchableOpacity accessibilityRole="button" accessibilityState={{expanded:open}} onPress={toggle}
      style={[styles.toggle,{backgroundColor:background}]}>
      <Text style={[styles.text,{color:textColor}]}>
        {open ? t('foodDetails.hideDetailedNutrition') : t('foodDetails.showMoreNutrition')}
      </Text>
      <IconSymbol ios_icon_name={open?'chevron.up':'chevron.down'}
        android_material_icon_name={open?'expand-less':'expand-more'} size={18} color={textColor} />
    </TouchableOpacity>
    {open && children}
  </>;
}

const styles=StyleSheet.create({
  toggle:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',
    paddingVertical:spacing.sm,paddingHorizontal:spacing.md,borderRadius:borderRadius.md,marginBottom:spacing.sm,minHeight:44},
  text:{fontSize:16,fontWeight:'600',flexShrink:1},
});
