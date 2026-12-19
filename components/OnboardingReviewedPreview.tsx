import React, {useEffect,useState} from 'react';
import {ActivityIndicator,Image,Text,View} from 'react-native';
import {supabase} from '@/lib/supabase/client';
import {acceptedGoalSnapshot,readActiveGoal} from '@/utils/activeGoal';
import {readReviewedPreview,type SetupMeal} from '@/utils/reviewedPlanCalendar';

import {hasReviewedPlanPreferenceProblem,reviewedPlanPreferenceHint} from '@/utils/reviewedPlanPreferenceProblem';

export const onboardingReviewedEnabled=process.env.EXPO_PUBLIC_REVIEWED_ONBOARDING_PLAN==='true';
type Preview={id:string;firstMeal:SetupMeal;owner:string};
export function useOnboardingReviewedPreview(owner:string|null,es:boolean){
 const [state,set]=useState<{loading:boolean;preview:Preview|null;restrictionOwner?:string}>({loading:false,preview:null});
 useEffect(()=>{
   if(!owner||!onboardingReviewedEnabled){set({loading:false,preview:null});return;}
   let current=true;
   set({loading:true,preview:null});
   void (async()=>{
     try{
       const before=await supabase.auth.getUser();
       if(!current||before.error||before.data.user?.id!==owner)return;
       const expected_goal=acceptedGoalSnapshot(await readActiveGoal(owner));
       if(!current)return;
       const result=await supabase.functions.invoke('generate-meal-plan',{body:{
         reviewed_daily_contract:1,entrypoint:'onboarding_preview',expected_goal,language:es?'es':'en',
       }});
       const after=await supabase.auth.getUser();
       if(!current||after.error||after.data.user?.id!==owner)return;
       if(result.error){
         const hint=await hasReviewedPlanPreferenceProblem(result.error);
         if(current&&hint)set({loading:false,preview:null,restrictionOwner:owner});
         return;
       }
       const preview=readReviewedPreview(result.data);
       if(preview)set({loading:false,preview:{...preview,owner}});
     }catch{/* No guessed plan or generic meal fallback. */}
     finally{if(current)set(prev=>({...prev,loading:false}));}
   })();
   return ()=>{current=false;};
 },[owner,es]);
 return {loading:state.loading,preview:state.preview?.owner===owner?state.preview:null,restrictionProblem:!!owner&&state.restrictionOwner===owner};
}
export function OnboardingReviewedPreview({preview,loading,es,restrictionProblem}:{preview:Preview|null;loading:boolean;es:boolean;restrictionProblem?:boolean}){
 if(loading)return <ActivityIndicator accessibilityLabel={es?'Preparando tu plan':'Preparing your plan'} />;
 if(!preview)return restrictionProblem?<Text style={{color:'#ddd',fontSize:13}}>{reviewedPlanPreferenceHint(es)}</Text>:null;
 const meal=preview.firstMeal;
 const {calories,protein,carbs,fat}=meal.nutrition;
 const macros=[protein,carbs,fat].map((n,i)=>`${['P','C',es?'G':'F'][i]} ${n.toLocaleString(es?'es':'en',{maximumFractionDigits:1})} g`).join(' · ');
 return <View style={{gap:6,paddingVertical:14}}>
  <Text style={{color:'#fff',fontWeight:'700'}}>{es?'La primera comida de tu plan':'The first meal in your plan'}</Text>
  <Image accessibilityLabel={meal.displayName} source={{uri:meal.imageUrl}} style={{width:'100%',height:130,borderRadius:12}} />
  {meal.imageIllustrative===true && <Text style={{color:'#ccc',fontSize:12}}>{es?'Imagen ilustrativa':'Illustrative image'}</Text>}
  <Text style={{color:'#fff'}}>{meal.displayName}</Text>
  <Text style={{color:'#fff'}}>{meal.multiplier} {es?'porciones':'servings'} · {Math.round(calories)} kcal · {macros}</Text>
  <Text style={{color:'#ccc'}}>{es?'3 comidas más en el plan completo':'3 more meals in the full plan'}</Text>
 </View>;
}
