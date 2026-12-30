import {useCallback,useEffect,useState} from 'react';
import {supabase} from '@/lib/supabase/client';
import {selectableRecipeStyleOptions} from '@/utils/mealPreferenceCompatibility';

type Draft={dietary_restrictions:string[];protein_preferences:string[];disliked_foods:string};
export type StyleEligibilityGoal={calories:number;protein:number;carbs:number;fat:number};
type Eligibility={availableStyles:string[];standardPlanAvailable:boolean|null;loading:boolean};
const failClosed:Eligibility={availableStyles:[],standardPlanAvailable:null,loading:false};
const keys=new Set<string>(selectableRecipeStyleOptions.map(([value])=>value));
export function useReviewedStyleEligibility(owner:string|null,es:boolean,draft:Draft,goal:StyleEligibilityGoal|null):Eligibility & {retry:()=>void} {
 const [attempt,setAttempt]=useState(0);
 const retry=useCallback(()=>setAttempt(value=>value+1),[]);
 const requestKey=owner&&goal?JSON.stringify({attempt,owner,language:es?'es':'en',draft_preferences:{
   dietary_restrictions:draft.dietary_restrictions,protein_preferences:draft.protein_preferences,disliked_foods:draft.disliked_foods,
 },goal}):null;
 const [state,setState]=useState<{requestKey:string;value:Eligibility}|null>(null);
 useEffect(()=>{
   if(!requestKey)return;
   let active=true;
   // No indefinite spinner or automatic duplicate request. Discard late results
   // and allow an explicit retry or No preference after the read deadline.
   const finish=(value:Eligibility)=>{if(active){active=false;clearTimeout(deadline);setState({requestKey,value});}};
   const deadline=setTimeout(()=>finish(failClosed),12000);
   const timer=setTimeout(()=>{
     void (async()=>{
       try{
         const {owner:requestedOwner,language,draft_preferences,goal}=JSON.parse(requestKey);
         const before=await supabase.auth.getUser();
         if(!active||before.error||before.data.user?.id!==requestedOwner){finish(failClosed);return;}
         const {data,error}=await supabase.functions.invoke('generate-meal-plan',{body:{language,draft_preferences,goal,entrypoint:'reviewed_style_eligibility'}});
         if(!active)return;
         const after=await supabase.auth.getUser();
         if(!active||after.error||after.data.user?.id!==requestedOwner||error||!Array.isArray(data?.available_styles)||
           typeof data?.standard_plan_available!=='boolean'){finish(failClosed);return;}
         finish({availableStyles:data.available_styles.filter((v:unknown):v is string=>typeof v==='string'&&keys.has(v)),
           standardPlanAvailable:data.standard_plan_available,loading:false});
       }catch{finish(failClosed);}
     })();
   },320);
   return ()=>{active=false;clearTimeout(timer);clearTimeout(deadline);};
 },[requestKey]);
 const result=!requestKey?failClosed:state?.requestKey===requestKey?state.value:{...failClosed,loading:true};
 return {...result,retry};
}
