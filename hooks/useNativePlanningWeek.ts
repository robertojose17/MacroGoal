import {randomUUID} from 'expo-crypto';
import {assignWeeklyPlanningDay} from '@/utils/assignWeeklyPlanningDay';
import {Alert} from 'react-native';
import {removeWeeklyPlanningAssignment} from '@/utils/removeWeeklyPlanningAssignment';
import {parseWindow,parseRemoval,beginAssignment,parseAssignment} from '@/utils/reviewedSavedCalendar';
import {canonicalTimezone} from '@/utils/profileTimezoneReconcile';
import {getAppLocale} from '@/lib/localization';
import {assertFreeAssignment,rememberFreeScheduledDate} from '@/utils/weeklyPremiumAccess';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useFocusEffect} from 'expo-router';
import {supabase} from '@/lib/supabase/client';
import {averagePlanningMacros} from '@/utils/planningTotals';
import {assignAndSchedulePlanningDay,commitPlanningDay,deletePlanningPlan,planningDateDisplay,planningWeekDates,
  selectedPlanningDates,selectPlanningDayItems,type PlanningRpc} from '@/utils/planningCalendar';

type MacroSource={plan_id:string;id:string;date:string;calories:number;protein:number;carbs:number;fats:number};
type Snapshot={owner:string;start:string;assignments:Record<string,string>;rows:Record<string,MacroSource[]>|null};
const rpc:PlanningRpc=(name,args)=>
  (supabase as unknown as {rpc:PlanningRpc}).rpc(name,args);
const NO_ASSIGNMENTS:Record<string,string>={};

export function useNativePlanningWeek(){
  const [start,setStart]=useState(()=>planningWeekDates()[0]);
  const dates=planningWeekDates(0,planningDateDisplay(start));
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [weekError,setWeekError]=useState(false);
  const [busy,setBusy]=useState(false);
  const reader=useRef(0), writer=useRef(false);
  const scope=useRef(start);
  scope.current=start;
  const lifetime=useRef(true);
  const ownerRef=useRef<string|null>(null);

  const refresh=useCallback(async()=>{
    const token=++reader.current;
    let gotAssignments=false;
    const current=()=>lifetime.current&&scope.current===start&&reader.current===token;
    setWeekError(false);
    setSnapshot(old=>old?.start===start?{...old,rows:null}:null);
    try{
      const auth=await supabase.auth.getUser();
      if(auth.error||!auth.data.user)throw Error('planning_owner_changed');
      const owner=auth.data.user.id;
      if(!current())return;
      ownerRef.current=owner;
      const end=planningWeekDates(0,planningDateDisplay(start))[6];
      const {data,error}=await supabase.from('day_plan_assignments').select('date,meal_plan_id')
        .eq('user_id',owner).gte('date',start).lte('date',end);
      if(error)throw error;
      const assignments=Object.fromEntries((data??[]).map(row=>[row.date,row.meal_plan_id]));
      if(!current())return;
      const check=await supabase.auth.getUser();
      if(!current())return;
      if(check.error||check.data.user?.id!==owner)throw Error('planning_owner_changed');
      setSnapshot({owner,start,assignments,rows:null});
      gotAssignments=true;
      const ids=[...new Set(Object.values(assignments))];
      const rows:Record<string,MacroSource[]>=Object.fromEntries(ids.map(id=>[id,[]]));
      if(ids.length){
        // Fetch every assigned source day before showing a weekly average, including catalog pages.
        const pageSize=500;
        for(let from=0;;from+=pageSize){
          const result=await supabase.from('meal_plan_items').select('id,plan_id,date,calories,protein,carbs,fats')
            .in('plan_id',ids).order('id',{ascending:true}).range(from,from+pageSize-1);
          if(!current())return;
          if(result.error||!result.data)throw result.error??Error('planning_totals_unavailable');
          for(const row of result.data)rows[row.plan_id]?.push(row);
          if(result.data.length<pageSize)break;
        }
      }
      const confirmed=await supabase.auth.getUser();
      if(!current())return;
      if(confirmed.error||confirmed.data.user?.id!==owner)throw Error('planning_owner_changed');
      setSnapshot({owner,start,assignments,rows});
    }catch{
      if(current()){
        if(!gotAssignments){setSnapshot(null);setWeekError(true);}
      }
    }
  },[start]);

  const refreshRef=useRef(refresh);
  refreshRef.current=refresh;
  useEffect(()=>{
    lifetime.current=true;
    const {data}=supabase.auth.onAuthStateChange((event,session)=>{
      if(event==='SIGNED_OUT'||(ownerRef.current!==null&&session?.user.id!==ownerRef.current)){
        ++reader.current;
        ownerRef.current=null;
        setSnapshot(null);
        if(session?.user.id)setTimeout(()=>{if(lifetime.current)void refreshRef.current();},0);
      }
    });
    return ()=>{lifetime.current=false;++reader.current;data.subscription.unsubscribe();};
  },[]);
  useFocusEffect(useCallback(()=>{void refresh();},[refresh]));

  const current=snapshot?.start===start?snapshot:null;
  const assignments=current?.assignments??NO_ASSIGNMENTS;
  const selected=selectedPlanningDates(dates,assignments);
  const macros=current?.rows?averagePlanningMacros(selected,current.rows,selectPlanningDayItems):null;

  function shiftWeek(step:number){
    setStart(old=>planningWeekDates(step,planningDateDisplay(old))[0]);
  }
  async function transact<T>(expectedOwner:string,work:()=>Promise<T>):Promise<T>{
    if(writer.current)throw Error('planning_busy');
    writer.current=true;
    setBusy(true);
    try{
      const auth=await supabase.auth.getUser();
      if(auth.error||auth.data.user?.id!==expectedOwner)throw Error('planning_owner_changed');
      return await work();
    }finally{writer.current=false;if(lifetime.current)setBusy(false);}
  }
  async function choose(owner:string,date:string,newPlan:string|null,priorPlan:string|null,premium:boolean){
    return transact(owner,async()=>{
      const reviewedRequest=async(body:Record<string,unknown>)=>{
          const checkOwner=async()=>{
            const auth=await supabase.auth.getUser();
            if(!lifetime.current||scope.current!==start||auth.error||auth.data.user?.id!==owner)
              throw Error('planning_owner_changed');
          };
          await checkOwner();
          const {data,error}=await supabase.functions.invoke('generate-meal-plan',{body});
          await checkOwner();
          if(error)throw error;
          return data;
      };
      const matchesTimezone=(zone:string)=>{
        const local=canonicalTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
        return !!local&&canonicalTimezone(zone)===local;
      };
      if(newPlan===null)return removeWeeklyPlanningAssignment({
        legacyRemove:()=>commitPlanningDay(owner,date,null,priorPlan,'remove',rpc),
        reviewedRequest,parseWindow,parseRemoval,planId:priorPlan,date,matchesTimezone,
        confirm:()=>new Promise<boolean>(resolve=>{
          const es=getAppLocale().startsWith('es');
          Alert.alert(es?'¿Quitar este día?':'Remove this day?',
            es?'Se quitarán las comidas pendientes de este día. Las que ya registraste se conservan.'
              :'Pending meals for this day will be removed. Meals you already logged are kept.',
            [{text:es?'Cancelar':'Cancel',style:'cancel',onPress:()=>resolve(false)},
             {text:es?'Quitar día':'Remove day',style:'destructive',onPress:()=>resolve(true)}],
            {cancelable:true,onDismiss:()=>resolve(false)});
        }),
      });
      if(!premium)await assertFreeAssignment(owner,date);
      const receipt=await assignWeeklyPlanningDay({
        legacyAssign:()=>assignAndSchedulePlanningDay(owner,date,newPlan,priorPlan,rpc),
        reviewedRequest,parseWindow,beginAssignment,parseAssignment,planId:newPlan,priorPlanId:priorPlan,
        date,allowReviewed:premium,matchesTimezone,newOperationId:randomUUID,
      });
      // A memo write failure cannot invalidate a confirmed server transaction.
      if(!premium)await rememberFreeScheduledDate(owner,date).catch(()=>{});
      return receipt;
    });
  }
  async function deletePlan(owner:string,id:string){
    return transact(owner,()=>deletePlanningPlan(owner,id,rpc));
  }
  return {dates,assignments,selected,macros,owner:current?.owner??null,ready:!!current,weekError,busy,shiftWeek,refresh,choose,deletePlan};
}
