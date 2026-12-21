import React,{useState,type Dispatch,type SetStateAction} from 'react';
import {Pressable,Text,View} from 'react-native';
import FoodPreferenceChip from '@/components/FoodPreferenceChip';
import type {PlanningSurfacePalette} from '@/utils/planningSurfaceTheme';
import {maxOnboardingExclusions,onboardingFoodGroups,readOnboardingFoodSelection,toggleOnboardingFoodSelection} from '@/utils/onboardingFoodOptions.mjs';

type Props={value:string;onChange:Dispatch<SetStateAction<string>>;es:boolean;palette:PlanningSurfacePalette;disabled?:boolean};
export default function OnboardingFoodExclusionChoices({value,onChange,es,palette,disabled=false}:Props){
 const selection=readOnboardingFoodSelection(value);
 const [expanded,setExpanded]=useState<number|null>(null);
 const language=es?1:0;
 const limit=selection.keys.length>=maxOnboardingExclusions;
 return <View style={{gap:8,marginBottom:16}}>
   <Text style={{color:palette.secondaryText,fontSize:14}}>
    {es?'Opcional. Esto filtra ingredientes de los planes sugeridos; no garantiza que un plato sea seguro para una alergia ni descarta el contacto cruzado.':'Optional. This filters ingredients from suggested plans; it does not guarantee allergy safety or rule out cross-contact.'}
   </Text>
   <FoodPreferenceChip label={es?'Sin exclusiones':'No exclusions'} palette={palette}
     disabled={disabled} selected={selection.valid&&!selection.keys.length} onPress={()=>onChange('')} />
   {!selection.valid&&<Text accessibilityLiveRegion="polite" style={{color:palette.error}}>
     {es?'Tu lista anterior no se puede verificar. Elige Sin exclusiones solo si quieres borrarla y volver a elegir.':'Your previous list could not be verified. Choose No exclusions only if you want to clear it and choose again.'}
   </Text>}
   {selection.valid&&<Text accessibilityLiveRegion="polite" style={{color:palette.secondaryText,fontSize:14}}>
     {es?`${selection.keys.length} de ${maxOnboardingExclusions} seleccionados`:`${selection.keys.length} of ${maxOnboardingExclusions} selected`}
   </Text>}
   {selection.valid&&onboardingFoodGroups.map((group,index)=>{
     const open=expanded===index;
     const count=group.options.filter(([key])=>selection.keys.includes(key)).length;
     return <View key={group.label[0]} style={{gap:6}}>
       <Pressable accessibilityRole="button" accessibilityState={{expanded:open}} onPress={()=>setExpanded(open?null:index)}
         style={{minHeight:44,justifyContent:'center'}}>
         <Text style={{color:palette.action,fontWeight:'600'}}>{group.label[language]}{count?` (${count})`:''} {open?'−':'+'}</Text>
       </Pressable>
       {open&&<View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>{
        group.options.map(([key,en,translated])=>{
         const selected=selection.keys.includes(key);
         return <FoodPreferenceChip key={key} label={es?translated:en} selected={selected}
           disabled={disabled||(limit&&!selected)} palette={palette} onPress={()=>onChange(previous=>toggleOnboardingFoodSelection(previous,key))}/>;
        })
       }</View>}
     </View>;
   })}
 </View>;
}
