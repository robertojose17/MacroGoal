import {OnboardingFoodExclusionRecovery} from '@/components/OnboardingFoodExclusionRecovery';
import React, {useEffect,useState} from 'react';
import {ActivityIndicator,Image,Pressable,Text,View} from 'react-native';
import {useTranslation} from 'react-i18next';
import {recipeStyleOptions} from '@/utils/mealPreferenceCompatibility';
import type {PlanningSurfacePalette} from '@/utils/planningSurfaceTheme';
import {supabase} from '@/lib/supabase/client';
import {acceptedGoalSnapshot,readActiveGoal} from '@/utils/activeGoal';
import {readReviewedPreview,type SetupMeal} from '@/utils/reviewedPlanCalendar';

import {hasReviewedPlanPreferenceProblem,reviewedPlanPreferenceHint} from '@/utils/reviewedPlanPreferenceProblem';

export const onboardingReviewedEnabled=process.env.EXPO_PUBLIC_REVIEWED_ONBOARDING_PLAN==='true';
type Preview={id:string;firstMeal:SetupMeal;owner:string};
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
   void (async()=>{
     try{
       const before=await supabase.auth.getUser();
       if(!current||before.error||before.data.user?.id!==owner)return;
       const expected_goal=acceptedGoalSnapshot(await readActiveGoal(owner));
       if(!current)return;
       const result=await supabase.functions.invoke('generate-meal-plan',{body:{
         reviewed_daily_contract:1,reviewed_style_contract:1,entrypoint:'onboarding_preview',expected_goal,language:es?'es':'en',
       }});
       const after=await supabase.auth.getUser();
       if(!current||after.error||after.data.user?.id!==owner)return;
       if(result.error){
         write({loading:false,preview:null,restrictionProblem:await hasReviewedPlanPreferenceProblem(result.error)});
         return;
       }
       const preview=readReviewedPreview(result.data);
       if(preview)write({loading:false,preview:{...preview,owner}});
     }catch{/* Keep manual mode available without substituting an unverified meal. */}
     finally{
       if(current)set(prev=>prev?.owner===owner&&prev.es===es&&prev.attempt===attempt&&prev.loading
         ? {...prev,loading:false} : prev);
     }
   })();
   return ()=>{current=false;};
 },[owner,es,attempt]);
 const enabled=!!owner&&onboardingReviewedEnabled;
 const scoped=enabled&&state?.owner===owner&&state.es===es&&state.attempt===attempt?state:null;
 const loading=enabled&&(!scoped||scoped.loading);
 return {loading,preview:scoped?.preview??null,restrictionProblem:!!scoped?.restrictionProblem,
   unavailable:enabled&&!loading&&!scoped?.preview,onRetry:()=>setAttempt(v=>v+1)};
}
export function OnboardingReviewedPreview({preview,loading,es,restrictionProblem,unavailable,onRetry,owner,palette}:{
 preview:Preview|null;loading:boolean;es:boolean;restrictionProblem?:boolean;unavailable?:boolean;onRetry:()=>void;owner:string|null;palette:PlanningSurfacePalette
}){
 return <View style={{gap:12}}>
   <Text accessibilityRole="header" style={{color:palette.text,fontSize:26,fontWeight:'700'}}>
     {es ? 'Tu plan del día' : 'Your daily plan'}
   </Text>
   <ReviewedPreviewContent {...{preview,loading,es,restrictionProblem,unavailable,onRetry,owner,palette}} />
 </View>;
}
function ReviewedPreviewContent({preview,loading,es,restrictionProblem,unavailable,onRetry,owner,palette}:Parameters<typeof OnboardingReviewedPreview>[0]){
 const {t}=useTranslation();
 if(loading)return <ActivityIndicator color={palette.action} accessibilityRole="progressbar" accessibilityLabel={es?'Preparando tu plan':'Preparing your plan'} />;
 if(!preview)return unavailable?<View style={{gap:8,paddingVertical:12}}>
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
 return <View style={{gap:8}}>
   <View style={{flexDirection:'row',alignItems:'center',gap:12,padding:12,borderRadius:14,backgroundColor:palette.card,borderColor:palette.border,borderWidth:1}}>
     <Image accessibilityLabel={meal.displayName} source={{uri:meal.imageUrl}}
       resizeMode="cover" style={{width:60,height:60,borderRadius:10,flexShrink:0}} />
     <View style={{flex:1,minWidth:0,gap:3}}>
       <Text style={{color:palette.secondaryText,fontSize:12,fontWeight:'600'}}>{es?'Desayuno':'Breakfast'}</Text>
       <Text style={{color:palette.text,fontWeight:'700'}}>{meal.displayName}</Text>
       <Text style={{color:palette.secondaryText,fontSize:12}}>
         {meal.multiplier} {es?(meal.multiplier===1?'porción':'porciones'):(meal.multiplier===1?'serving':'servings')} · {Math.round(calories)} kcal · {macros}
       </Text>
       {meal.imageIllustrative===true && <Text style={{color:palette.secondaryText,fontSize:11}}>{es?'Imagen ilustrativa':'Illustrative image'}</Text>}
       {meal.matchedStyleKeys?.length ? <Text style={{color:palette.secondaryText,fontSize:12}}>
         {es?'Estilo incluido:':'Style included:'} {recipeStyleOptions
           .filter(([key])=>meal.matchedStyleKeys?.includes(key))
           .map(([,label])=>t(`onboarding.${label}`)).join(' · ')}
       </Text> : null}
     </View>
   </View>
   {(es?['Almuerzo','Cena','Merienda']:['Lunch','Dinner','Snack']).map(slot =>
     <View key={slot} accessible accessibilityLabel={`${slot}, ${es?'bloqueado':'locked'}`}
       style={{flexDirection:'row',alignItems:'center',gap:12,padding:12,minHeight:54,borderRadius:14,borderWidth:1,borderColor:palette.border,backgroundColor:palette.card}}>
       <Text accessibilityElementsHidden importantForAccessibility="no" style={{fontSize:16}}>🔒</Text>
       <Text style={{color:palette.secondaryText,fontWeight:'600'}}>{slot}</Text>
     </View>
   )}
 </View>;
}
