import React,{useState,type Dispatch,type SetStateAction} from 'react';
import {Pressable,Text,View} from 'react-native';
import FoodPreferenceChip from '@/components/FoodPreferenceChip';
import type {PlanningSurfacePalette} from '@/utils/planningSurfaceTheme';
import {maxOnboardingExclusions,onboardingFoodGroups,readOnboardingFoodSelection,toggleOnboardingFoodSelection} from '@/utils/onboardingFoodOptions.mjs';

type Props={value:string;onChange:Dispatch<SetStateAction<string>>;es:boolean;palette:PlanningSurfacePalette;disabled?:boolean};
export default function OnboardingFoodExclusionChoices({value,onChange,es,palette,disabled=false}:Props){
 const selection=readOnboardingFoodSelection(value);
 const [open,setOpen]=useState(false);
 const [expanded,setExpanded]=useState<number|null>(null);
 const language=es?1:0;
 const count=selection.keys.length;
 const limit=count>=maxOnboardingExclusions;
 const none=es?'Sin exclusiones':'No exclusions';
 const summary=!selection.valid?(es?'Revisar exclusiones':'Review exclusions')
   : !count?none : es?`${count} ${count===1?'exclusión':'exclusiones'}`:`${count} ${count===1?'exclusion':'exclusions'}`;
 const close=()=>{setOpen(false);setExpanded(null);};
 return <View style={{gap:8,marginBottom:16}}>
   <View style={{borderColor:palette.border,borderWidth:1,borderRadius:12,backgroundColor:palette.card}}>
     <Pressable accessibilityRole="button" accessibilityState={{expanded:open,disabled}}
       accessibilityLabel={es?`Exclusiones de ingredientes: ${summary}`:`Ingredient exclusions: ${summary}`}
       disabled={disabled} onPress={()=>open?close():setOpen(true)}
       style={{minHeight:48,flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:12,gap:8}}>
       <Text style={{flex:1,color:palette.text,fontWeight:'600'}}>{summary}</Text>
       <Text accessible={false} accessibilityElementsHidden importantForAccessibility="no"
         style={{color:palette.action,fontSize:16}}>{open?'⌃':'⌄'}</Text>
     </Pressable>
     {open && <View style={{borderTopWidth:1,borderTopColor:palette.border,padding:12,gap:6}}>
       {(count>0||!selection.valid)&&<FoodPreferenceChip label={none} palette={palette}
         disabled={disabled} selected={false} onPress={()=>onChange('')} />}
       {selection.valid&&onboardingFoodGroups.map((group,index)=>{
         const groupOpen=expanded===index;
         const groupCount=group.options.filter(([key])=>selection.keys.includes(key)).length;
         return <View key={group.label[0]} style={{borderBottomWidth:1,borderBottomColor:palette.border}}>
           <Pressable accessibilityRole="button" accessibilityState={{expanded:groupOpen,disabled}} disabled={disabled}
             onPress={()=>setExpanded(groupOpen?null:index)}
             style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',minHeight:44,gap:8}}>
             <Text style={{flex:1,color:palette.text,fontWeight:'600'}}>{group.label[language]}{groupCount?` (${groupCount})`:''}</Text>
             <Text accessible={false} accessibilityElementsHidden importantForAccessibility="no" style={{color:palette.action}}>{groupOpen?'−':'+'}</Text>
           </Pressable>
           {groupOpen&&<View style={{flexDirection:'row',flexWrap:'wrap',gap:8,paddingBottom:10}}>{
             group.options.map(([key,en,translated])=>{
               const selected=selection.keys.includes(key);
               return <FoodPreferenceChip key={key} label={es?translated:en} selected={selected}
                 disabled={disabled||(limit&&!selected)} palette={palette} onPress={()=>onChange(previous=>toggleOnboardingFoodSelection(previous,key))}/>;
             })
           }</View>}
         </View>;
       })}
       {limit&&<Text accessibilityLiveRegion="polite" style={{color:palette.secondaryText,fontSize:12}}>
         {es?`Máximo: ${maxOnboardingExclusions} exclusiones.`:`Maximum: ${maxOnboardingExclusions} exclusions.`}
       </Text>}
       <Pressable accessibilityRole="button" onPress={close} style={{minHeight:44,alignItems:'flex-end',justifyContent:'center'}}>
         <Text style={{color:palette.action,fontWeight:'700'}}>{es?'Listo':'Done'}</Text>
       </Pressable>
     </View>}
   </View>
   {!selection.valid&&<Text accessibilityLiveRegion="polite" style={{color:palette.error}}>
     {es?'Tu lista anterior no se puede verificar. Elige Sin exclusiones solo si quieres borrarla y volver a elegir.':'Your previous list could not be verified. Choose No exclusions only if you want to clear it and choose again.'}
   </Text>}
   <Text style={{color:palette.secondaryText,fontSize:12}}>
    {es?'Opcional. Esto filtra ingredientes de los planes sugeridos; no garantiza que un plato sea seguro para una alergia ni descarta el contacto cruzado.':'Optional. This filters ingredients from suggested plans; it does not guarantee allergy safety or rule out cross-contact.'}
   </Text>
 </View>;
}
