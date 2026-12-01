import {useCallback,useEffect,useRef,useState} from 'react';
import {useFocusEffect} from 'expo-router';
import {AppState} from 'react-native';
import {supabase} from '@/lib/supabase/client';
import {subscribeGoalChanged,subscribeJourneyWeightChanged} from '@/utils/goalChangeEvents';
import {dailyBurnLogWindow,summarizeDailyBurnLogs,type DailyBurnLoggedProgress} from '@/utils/dailyBurnLoggedProgress';

/** Read only the signed-in owner's existing canonical tracking rows. */
export function useDailyBurnLoggedProgress(owner:string, enabled:boolean){
 const [snapshot,setSnapshot]=useState<{owner:string;value:DailyBurnLoggedProgress}|null>(null);
 const actor=useRef(owner); actor.current=owner;
 const enabledRef=useRef(enabled); enabledRef.current=enabled;
 useFocusEffect(useCallback(()=>{
  if(!enabled)return;
  let active=true,request:AbortController|null=null;
  const clear=()=>{request?.abort();request=null;setSnapshot(null);};
  const refresh=()=>{
   clear();
   if(AppState.currentState!=='active')return;
   const controller=new AbortController();request=controller;
   const current=()=>active&&actor.current===owner&&enabledRef.current&&request===controller&&!controller.signal.aborted&&AppState.currentState==='active';
   void (async()=>{
    const auth=await supabase.auth.getSession();
    if(!current()||auth.error||auth.data.session?.user.id!==owner)return;
    const profile=await supabase.from('users').select('id,timezone,journey_start_date').eq('id',owner).abortSignal(controller.signal).single();
    if(!current()||profile.error||profile.data?.id!==owner||!profile.data.timezone)return;
    const window=dailyBurnLogWindow(profile.data.timezone,profile.data.journey_start_date,new Date());
    const [weights,meals]=await Promise.all([
     supabase.from('check_ins').select('date,weight').eq('user_id',owner).gte('date',window.firstDate).lte('date',window.today).not('weight','is',null).limit(60).abortSignal(controller.signal),
     supabase.from('meals').select('date,meal_items!inner(calories,is_scheduled)').eq('user_id',owner).gte('date',window.firstDate).lt('date',window.today).eq('meal_items.is_scheduled',false).gt('meal_items.calories',0).limit(500).abortSignal(controller.signal),
    ]);
    if(!current()||weights.error||meals.error||!weights.data||!meals.data||weights.data.length===60||meals.data.length===500)return;
    const [session,verify]=await Promise.all([
     supabase.auth.getSession(),
     supabase.from('users').select('id,timezone,journey_start_date').eq('id',owner).abortSignal(controller.signal).single(),
    ]);
    if(!current()||session.error||session.data.session?.user.id!==owner||verify.error||verify.data?.id!==owner||
       verify.data.timezone!==profile.data.timezone||verify.data.journey_start_date!==profile.data.journey_start_date||
       dailyBurnLogWindow(profile.data.timezone,profile.data.journey_start_date,new Date()).today!==window.today)return;
    setSnapshot({owner,value:summarizeDailyBurnLogs(window,weights.data,meals.data)});
   })().catch(()=>{});
  };
  let timer:ReturnType<typeof setTimeout>|null=null;
  const changed=(changedOwner?:string)=>{if(changedOwner===undefined||changedOwner===owner)refresh();};
  const goals=subscribeGoalChanged(changed),weights=subscribeJourneyWeightChanged(changed);
  const app=AppState.addEventListener('change',next=>{if(next==='active')refresh();else clear();});
  const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{
   if(timer)clearTimeout(timer);
   if(session?.user.id!==owner){clear();return;}
   if(!request)timer=setTimeout(refresh,0);
  });
  refresh();
  return()=>{active=false;if(timer)clearTimeout(timer);clear();app.remove();subscription.unsubscribe();goals();weights();};
 },[owner,enabled]));
 useEffect(()=>{if(!enabled)setSnapshot(null);},[enabled]);
 return enabled&&snapshot?.owner===owner?snapshot.value:null;
}
