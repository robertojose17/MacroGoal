import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import type { PlanningSurfacePalette } from '@/utils/planningSurfaceTheme';
import type { SetupMeal } from '@/utils/reviewedPlanCalendar';

type Props = { meal: SetupMeal; es: boolean; palette: PlanningSurfacePalette };

export function OnboardingBreakfastTeaser({meal,es,palette}:Props) {
  const locale=es?'es':'en';
  const value=(n:number,digits=1)=>n.toLocaleString(locale,{maximumFractionDigits:digits});
  const {calories,protein,carbs,fat}=meal.nutrition;
  return <View style={styles.body}>
    <Text style={{color:palette.secondaryText,fontWeight:'700'}}>{es?'Desayuno':'Breakfast'}</Text>
    <Text accessibilityRole="header" style={[styles.heading,{color:palette.text}]}>{meal.displayName}</Text>
    <Image source={{uri:meal.imageUrl}} accessibilityLabel={meal.displayName} style={[styles.photo,{backgroundColor:palette.card}]} />
    {meal.imageIllustrative&&<Text style={{color:palette.secondaryText,fontSize:12}}>{es?'Imagen ilustrativa':'Illustrative image'}</Text>}
    <Text style={{color:palette.text,fontWeight:'600'}}>
      {value(meal.multiplier)} {es?(meal.multiplier===1?'porción':'porciones'):(meal.multiplier===1?'serving':'servings')}
      {' · '}{value(calories,0)} kcal
    </Text>
    <Text style={{color:palette.secondaryText}}>
      {es?'Proteína':'Protein'} {value(protein)} g · {es?'Carbohidratos':'Carbs'} {value(carbs)} g · {es?'Grasas':'Fat'} {value(fat)} g
    </Text>
    <View style={[styles.locked,{backgroundColor:palette.card,borderColor:palette.border}]}>
      <Text accessibilityRole="header" style={[styles.subheading,{color:palette.text}]}>{es?'Ingredientes y preparación':'Ingredients and directions'}</Text>
      {/* Only decorative bars sit below the fade. Locked recipe data is not sent to this screen. */}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{gap:9}}>
        {[92,78,86].map(width=><View key={width} style={{alignSelf:'stretch',marginRight:`${100-width}%`,height:9,borderRadius:5,backgroundColor:palette.border}} />)}
        <LinearGradient pointerEvents="none" colors={['transparent',palette.card]} style={StyleSheet.absoluteFillObject} />
      </View>
      <Text style={{color:palette.secondaryText}}>{es?'🔒 Desbloquea tu plan para ver la receta completa.':'🔒 Unlock your plan to see the full recipe.'}</Text>
    </View>
  </View>;
}

const styles=StyleSheet.create({
  body:{gap:10}, heading:{fontSize:26,fontWeight:'700'},
  photo:{height:184,width:'100%',borderRadius:14},
  locked:{padding:14,borderRadius:14,borderWidth:1,gap:12},
  subheading:{fontSize:16,fontWeight:'700'},
});
