import {OnboardingFoodExclusionRecovery} from '@/components/OnboardingFoodExclusionRecovery';
import React, {useEffect,useState} from 'react';
import {ActivityIndicator,Image,Pressable,Text,View} from 'react-native';
import {useTranslation} from 'react-i18next';
import {recipeStyleOptions} from '@/utils/mealPreferenceCompatibility';
import type {PlanningSurfacePalette} from '@/utils/planningSurfaceTheme';
import {supabase} from '@/lib/supabase/client';
import {acceptedGoalSnapshot,readActiveGoal} from '@/utils/activeGoal';
import {readReviewedPreview,type SetupMeal} from '@/utils/reviewedPlanCalendar';
import {onboardingDayGoal,readOnboardingDayTotals,type DayMacros} from '@/utils/onboardingPlanNutrition';

import {hasReviewedPlanPreferenceProblem,reviewedPlanPreferenceHint} from '@/utils/reviewedPlanPreferenceProblem';

export const onboardingReviewedEnabled=process.env.EXPO_PUBLIC_REVIEWED_ONBOARDING_PLAN==='true';
type Preview={id:string;firstMeal:SetupMeal;owner:string;goal?:DayMacros;dayTotals?:DayMacros};
export function useOnboardingReviewedPreview(owner:string|null,es:boolean){
 const [attempt,setAttempt]=useState(0);
 type Result={owner:string;es:boolean;attempt:number;loading:boolean;preview:Preview|null;restrictionProblem?:boolean};
 const [state,set]=useState<Result|null>(null);
 useEffect(()=>{
   if(!owner||!onboardingReviewedEnabled)return;
   let current=true;
   const request={owner,es,attempt};
   const write=(value:Pick<Result,'loading'|'preview'|'restrictionProblem'>)=>{
     if(current)set({...request,...value});
   };
   write({loading:true,preview:null});
   // Preserve the manual exit and show retry even when a provider never settles.
   // The original request is never replayed automatically; late reads cannot
   // update previews or issue a subsequent owner verification.
   const deadline=setTimeout(()=>{
     if(current){write({loading:false,preview:null});current=false;}
   },20000);
   void (async()=>{
     try{
       const before=await supabase.auth.getUser();
       if(!current||before.error||before.data.user?.id!==owner)return;
       const expected_goal=acceptedGoalSnapshot(await readActiveGoal(owner));
       if(!current)return;
       const result=await supabase.functions.invoke('generate-meal-plan',{body:{
         reviewed_daily_contract:1,reviewed_style_contract:1,entrypoint:'onboarding_preview',expected_goal,language:es?'es':'en',
       }});
       if(!current)return;
       const after=await supabase.auth.getUser();
       if(!current||after.error||after.data.user?.id!==owner)return;
       if(result.error){
         write({loading:false,preview:null,restrictionProblem:await hasReviewedPlanPreferenceProblem(result.error)});
         return;
       }
       const preview=readReviewedPreview(result.data);
       if(preview)write({loading:false,preview:{...preview,owner,goal:onboardingDayGoal(expected_goal),
         dayTotals:readOnboardingDayTotals(result.data)??undefined}});
     }catch{/* Keep manual mode available without substituting an unverified meal. */}
     finally{
       clearTimeout(deadline);
       if(current)set(prev=>prev?.owner===owner&&prev.es===es&&prev.attempt===attempt&&prev.loading
         ? {...prev,loading:false} : prev);
     }
   })();
   return ()=>{current=false;clearTimeout(deadline);};
 },[owner,es,attempt]);
 const enabled=!!owner&&onboardingReviewedEnabled;
 const scoped=enabled&&state?.owner===owner&&state.es===es&&state.attempt===attempt?state:null;
 const loading=enabled&&(!scoped||scoped.loading);
 return {loading,preview:scoped?.preview??null,restrictionProblem:!!scoped?.restrictionProblem,
   unavailable:enabled&&!loading&&!scoped?.preview,onRetry:()=>setAttempt(v=>v+1)};
}
export function OnboardingReviewedPreview({preview,loading,es,restrictionProblem,unavailable,onRetry,owner,palette,onSeeBreakfast}:{
 preview:Preview|null;loading:boolean;es:boolean;restrictionProblem?:boolean;unavailable?:boolean;onRetry:()=>void;owner:string|null;palette:PlanningSurfacePalette;onSeeBreakfast?:()=>void
}){
 return <View style={{gap:12}}>
   <Text accessibilityRole="header" style={{color:palette.text,fontSize:26,fontWeight:'700'}}>
     {es ? 'Tu plan del día' : 'Your daily plan'}
   </Text>
   <ReviewedPreviewContent {...{preview,loading,es,restrictionProblem,unavailable,onRetry,owner,palette,onSeeBreakfast}} />
 </View>;
}
function ReviewedPreviewContent({preview,loading,es,restrictionProblem,unavailable,onRetry,owner,palette,onSeeBreakfast}:Parameters<typeof OnboardingReviewedPreview>[0]){
 const {t}=useTranslation();
 if(loading)return <ActivityIndicator color={palette.action} accessibilityRole="progressbar" accessibilityLabel={es?'Preparando tu plan':'Preparing your plan'} />;
 if(!preview||!owner||preview.owner!==owner)return unavailable?<View style={{gap:8,paddingVertical:12}}>
   <Text accessibilityLiveRegion="polite" style={{color:palette.secondaryText,fontSize:13}}>{restrictionProblem
     ? (owner?(es?'Revisa las preferencias de tu plan o continúa manualmente.':'Review your plan preferences or continue manually.'):reviewedPlanPreferenceHint(es))
     : es?'No pudimos preparar tu plan con tus metas y preferencias. Puedes reintentar o continuar manualmente.'
       :'We couldn’t prepare a plan for your goals and preferences. You can retry or continue manually.'}</Text>
   {restrictionProblem&&owner?<OnboardingFoodExclusionRecovery key={owner} owner={owner} es={es} palette={palette} onSaved={onRetry}/>:<Pressable accessibilityRole="button" onPress={onRetry} style={{minHeight:44,justifyContent:'center'}}>
     <Text style={{color:palette.action,fontWeight:'700'}}>{es?'Reintentar plan':'Retry plan'}</Text>
   </Pressable>}
 </View>:null;
 const meal=preview.firstMeal;
 const {calories,protein,carbs,fat}=meal.nutrition;
 const macros=[protein,carbs,fat].map((n,i)=>`${['P','C',es?'G':'F'][i]} ${n.toLocaleString(es?'es':'en',{maximumFractionDigits:1})} g`).join(' · ');
 const columns = ([
   ['calories',es?'Calorías':'Calories','kcal'],
   ['protein',es?'Proteína':'Protein','g'],
   ['carbs',es?'Carbos':'Carbs','g'],
   ['fat',es?'Grasas':'Fat','g'],
 ] as const);
 const cell={flex:1,minWidth:0,textAlign:'center' as const,fontSize:12};
 const labelCell={flex:1.2,minWidth:0,fontSize:12};
 const row={flexDirection:'row' as const,alignItems:'center' as const,gap:4};
 const breakfastStyle={flexDirection:'row' as const,alignItems:'center' as const,gap:10,padding:12,borderRadius:14,
   backgroundColor:palette.card,borderColor:palette.border,borderWidth:1};
 const serving=`${meal.multiplier} ${es?(meal.multiplier===1?'porción':'porciones'):(meal.multiplier===1?'serving':'servings')} · ${Math.round(calories)} kcal · ${macros}`;
 const breakfastLabel=es?'Desayuno':'Breakfast';
 const breakfastContents=<>
   <Image accessible={false} source={{uri:meal.imageUrl}}
     resizeMode="cover" style={{width:60,height:60,borderRadius:10,flexShrink:0}} />
   <View style={{flex:1,minWidth:0,gap:3}}>
     <Text style={{color:palette.secondaryText,fontSize:12,fontWeight:'600'}}>{breakfastLabel}</Text>
     <Text style={{color:palette.text,fontWeight:'700'}}>{meal.displayName}</Text>
     <Text style={{color:palette.secondaryText,fontSize:12}}>{serving}</Text>
     {meal.matchedStyleKeys?.length ? <Text style={{color:palette.secondaryText,fontSize:12}}>
       {es?'Estilo incluido:':'Style included:'} {recipeStyleOptions
         .filter(([key])=>meal.matchedStyleKeys?.includes(key))
         .map(([,label])=>t(`onboarding.${label}`)).join(' · ')}
     </Text> : null}
   </View>
 </>;
 return <View style={{gap:8}}>
   {onSeeBreakfast && preview.goal && <View style={{gap:8,padding:10,borderRadius:14,backgroundColor:palette.card,borderWidth:1,borderColor:palette.border}}>
     <View style={row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
       <View style={labelCell} />
       {columns.map(([key,label])=><Text key={key} style={[cell,{color:palette.secondaryText,fontWeight:'600'}]}>{label}</Text>)}
     </View>
     {([{key:'goal', label:es?'Tu meta':'Your goal', values:preview.goal},
       {key:'plan', label:es?'Este plan':'This plan', values:preview.dayTotals}]).map(({key,label,values})=>
       <View key={key} style={[row,{borderTopWidth:1,borderTopColor:palette.border,paddingTop:8}]}>
         <Text style={[labelCell,{color:palette.text,fontWeight:'700'}]}>{label}</Text>
         {columns.map(([macro,heading,unit])=>{
           const value=values?`${values[macro].toLocaleString(es?'es':'en',{maximumFractionDigits:macro==='calories'?0:1})} ${unit}`:'—';
           return <Text key={macro} accessibilityLabel={`${label}, ${heading}: ${value}`}
             style={[cell,{color:palette.text,fontVariant:['tabular-nums']}]}>{value}</Text>;
         })}
       </View>)}
     {!preview.dayTotals && <Text style={{color:palette.secondaryText,fontSize:12}}>{es?'Totales del plan no disponibles.':'Plan totals unavailable.'}</Text>}
   </View>}
   {onSeeBreakfast
     ? <Pressable accessibilityRole="button" accessibilityLabel={`${breakfastLabel}: ${meal.displayName}. ${serving}`}
         accessibilityHint={es?'Abre la vista previa de la receta':'Opens the recipe preview'}
         onPress={onSeeBreakfast} style={({pressed})=>[breakfastStyle,{opacity:pressed?0.76:1}]}>
         {breakfastContents}
         <Text accessible={false} accessibilityElementsHidden importantForAccessibility="no"
           style={{color:palette.action,fontSize:24}}>›</Text>
       </Pressable>
     : <View style={breakfastStyle}>{breakfastContents}</View>}
   {(es?['Almuerzo','Cena','Merienda']:['Lunch','Dinner','Snack']).map(slot =>
     <View key={slot} accessible accessibilityLabel={`${slot}, ${es?'bloqueado':'locked'}`}
       style={{flexDirection:'row',alignItems:'center',gap:12,padding:12,minHeight:54,borderRadius:14,borderWidth:1,borderColor:palette.border,backgroundColor:palette.card}}>
       <Text accessibilityElementsHidden importantForAccessibility="no" style={{fontSize:16}}>🔒</Text>
       <Text style={{color:palette.secondaryText,fontWeight:'600'}}>{slot}</Text>
     </View>
   )}
 </View>;
}
