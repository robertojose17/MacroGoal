import React,{useCallback,useEffect,useRef,useState} from 'react';
import {ActivityIndicator,Alert,Text,TouchableOpacity,View} from 'react-native';
import {randomUUID} from 'expo-crypto';
import {supabase} from '@/lib/supabase/client';
import {syncProfileTimezone} from '@/utils/reviewedProfileTimezoneSync';
import {canonicalTimezone} from '@/utils/profileTimezoneReconcile';
import {beginAssignment,parseAssignment,parseRemoval,parseWindow,retryAssignment,showDate,type Window,type Operation} from '@/utils/reviewedSavedCalendar';

const enabled=process.env.EXPO_PUBLIC_REVIEWED_PLAN_CALENDAR==='true';

type CalendarProps={
 owner:string;preview:string;saveReady:boolean;mode?:'onboarding'|'planning';es:boolean;color:string;
};
export function ReviewedSavedCalendar(props:CalendarProps){
 return <ReviewedSavedCalendarSession key={props.owner+'|'+props.preview+'|'+(props.mode??'onboarding')} {...props}/>;
}
function ReviewedSavedCalendarSession({owner,preview,mode='onboarding',es,color,saveReady}:CalendarProps){
 const [window,setWindow]=useState<Window|null>(null), [selected,setSelected]=useState<string[]>([]);
 const [missing,setMissing]=useState(false);
 const [busy,setBusy]=useState(false), [message,setMessage]=useState('');
 const [retry,setRetry]=useState<{window:Window;ops:Operation[]}|null>(null);
 const lock=useRef(false), mounted=useRef(false);
 const scope=owner+'|'+preview+'|'+mode;
 const identity=useRef(scope);identity.current=scope;
 const isCurrent=useCallback(()=>mounted.current&&identity.current===scope,[scope]);
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
 const text=useCallback((s:string,e:string)=>es?s:e,[es]);
 const request=useCallback(async(entrypoint:string, extra={})=>{
   const auth=await supabase.auth.getUser();
   if(!isCurrent()||auth.error||auth.data.user?.id!==owner)throw new Error('wrong_account');
   if(entrypoint==='reviewed_calendar_assign'||entrypoint==='reviewed_calendar_remove'){
     const zone=(extra as {calendar_context?:Window['calendar_context']}).calendar_context?.timezone;
     if(canonicalTimezone(zone)!==canonicalTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone))
       throw new Error('reviewed_calendar_context_changed');
   }
   const {data,error}=await supabase.functions.invoke('generate-meal-plan',{body:{
     reviewed_daily_contract:1,entrypoint,preview_id:preview,...(entrypoint==='reviewed_daily_save_for_calendar'?{}:{mode}),...extra}});
   const after=await supabase.auth.getUser();
   if(!isCurrent()||after.error||after.data.user?.id!==owner)throw new Error('wrong_account');
   if(error){
     let code:string|undefined;
     const ctx=(error as {context?:Response}).context;
     try{code=typeof ctx?.json==='function'?(await ctx.json())?.error:undefined;}catch{/* unexpected HTTP body */}
     if(['reviewed_calendar_context_changed','reviewed_plan_not_saved','timezone_required'].includes(code??''))throw new Error(code);
     throw new Error('calendar_unavailable');
   }
   return data;
 },[owner,preview,mode,isCurrent]);
 const refresh=useCallback(async()=>{
   setWindow(null);setSelected([]);
   const zone=await syncProfileTimezone(owner,isCurrent);
   if(!isCurrent())return;
   if(!zone)throw new Error('timezone_sync_unverified');
   const raw=await request('reviewed_calendar_read');
   const result=parseWindow(raw,preview,mode);
   if(!result)throw new Error('calendar_unavailable');
   if(canonicalTimezone(result.calendar_context.timezone)!==zone)throw new Error('timezone_sync_unverified');
   if(isCurrent()){setWindow(result);setMissing(false);}
 },[request,owner,preview,mode,isCurrent]);
 const load=useCallback(async()=>{
   if(!enabled||lock.current)return;
   lock.current=true;setBusy(true);setMessage('');
   try{await refresh();}catch(e){
     if(mounted.current)setMissing((e as Error).message==='reviewed_plan_not_saved');
     if(mounted.current)setMessage((e as Error).message==='reviewed_plan_not_saved'?
       text('Este plan aún no está guardado. No se asignó ningún día.','This plan is not saved yet. No day was assigned.'):
       ['timezone_required','timezone_sync_unverified','timezone_unavailable'].includes((e as Error).message)
       ?text('No pudimos verificar la zona horaria del dispositivo. Revisa la hora en Settings y actualiza las fechas.','Could not verify your device time zone. Check the time settings and refresh the dates.')
       :text('No pudimos cargar las fechas del plan.','Could not load the plan dates.'));
   }finally{lock.current=false;if(mounted.current)setBusy(false);}
 },[refresh,text]);
 useEffect(()=>{void load();},[load]);
 const save=async()=>{
   if(!enabled||lock.current||!saveReady||!missing)return;
   lock.current=true;setBusy(true);setMessage('');
   try{
     const result=await request('reviewed_daily_save_for_calendar',{confirmed:true});
     if(result?.reviewed_daily_contract!==1||result.preview_id!==preview||result.scheduled!==false||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(result.plan_id??''))
       throw new Error('unverified_save');
     if(!mounted.current)return;
     setMissing(false);
     try{await refresh();}
     catch{if(mounted.current)setMessage(text('Plan guardado. Actualiza las fechas para elegir tus días.', 'Plan saved. Refresh the dates to choose your days.'));}
   }catch{
     if(mounted.current)setMessage(text('No se pudo confirmar si el plan se guardó. Actualiza antes de volver a intentarlo.', 'Could not confirm whether the plan was saved. Refresh before retrying.'));
     if(mounted.current)setMissing(false);
   }finally{lock.current=false;if(mounted.current)setBusy(false);}
 };
 const assign=async()=>{
   if(!enabled||lock.current||!window)return;
   const draft=retry??{window,ops:beginAssignment(window,selected,randomUUID)};
   if(!draft.ops.length)return;
   lock.current=true;setBusy(true);setMessage('');
   try{
     const raw=await request('reviewed_calendar_assign',{calendar_context:draft.window.calendar_context,confirmed:true,operations:draft.ops});
     const results=parseAssignment(raw,draft.window,draft.ops);
     if(!results)throw new Error('calendar_unavailable');
     const remaining=retryAssignment(draft.ops,results);
     if(!mounted.current)return;
     const conflicts=results.some(r=>r.state!=='assigned'&&r.state!=='retry');
     setSelected([]);
     setRetry(remaining.length?{window:draft.window,ops:remaining}:null);
     setWindow(prev=>prev?{...prev,dates:prev.dates.map(d=>{
       const hit=results.find(r=>r.date===d.date&&r.state==='assigned');
       return hit&&hit.version!==undefined?{...d,state:'assigned',version:hit.version}:d;
     })}:null);
     if(remaining.length){setMessage(text('Algunas fechas quedaron sin confirmar. Reintenta solo esas fechas.','Some dates are unconfirmed. Retry those dates only.'));return;}
     setMessage(conflicts?text('Algunas fechas ya no están disponibles. Revisa el calendario.','Some dates are no longer available. Review the calendar.'):
       text('Se asignaron los días elegidos. No se registró ninguna comida.','Selected days assigned. No meals were logged.'));
     if(conflicts){try{await refresh();}catch{/* Refresh button remains available. */}}
   }catch(e){
     if(!mounted.current)return;
     if((e as Error).message==='wrong_account'){setSelected([]);setRetry(null);setWindow(null);return;}
     if((e as Error).message==='reviewed_calendar_context_changed'){
       setSelected([]);setRetry(null);
       setMessage(text('Cambió el calendario. Revisa y vuelve a elegir tus días.','The calendar changed. Review and choose your days again.'));
       try{await refresh();}catch{/* No fallback dates. */}
     }else{
       setRetry(draft);setSelected([]);
       setMessage(text('No se pudo confirmar la respuesta. Puedes reintentar los mismos días.','Could not confirm the response. You can retry the same dates.'));
     }
   }finally{lock.current=false;if(mounted.current)setBusy(false);}
 };
 const remove=async(date:string,expected_version:number)=>{
   if(!enabled||lock.current||retry||!window||!isCurrent())return;
   const activeWindow=window;
   if(!activeWindow.dates.some(row=>row.date===date&&row.state==='assigned'&&row.version===expected_version))return;
   lock.current=true;setBusy(true);setMessage('');
   try{
     const raw=await request('reviewed_calendar_remove',{calendar_context:activeWindow.calendar_context,confirmed:true,date,expected_version});
     const receipt=parseRemoval(raw,activeWindow,{date,expected_version});
     if(!receipt)throw Error('calendar_remove_unconfirmed');
     if(!isCurrent())return;
     setWindow(prev=>prev?{...prev,dates:prev.dates.map(row=>row.date===receipt.date?{...row,state:'removed',version:receipt.version}:row)}:null);
     setMessage(text('Día quitado del plan. Tus comidas registradas se conservan.','Day removed from the plan. Your logged meals are kept.'));
   }catch(error){
     if(!isCurrent())return;
     if((error as Error).message==='wrong_account'){setWindow(null);setSelected([]);return;}
     try{await refresh();}catch{/* Clear uncertain dates and allow manual refresh. */}
     if(isCurrent())setMessage(text('No pudimos confirmar el cambio. Revisa las fechas antes de intentarlo otra vez.','We could not confirm the change. Check your dates before trying again.'));
   }finally{lock.current=false;if(isCurrent())setBusy(false);}
 };
 const confirmRemove=(date:string,revision:number)=>{
   if(busy||retry||lock.current)return;
   Alert.alert(text('¿Quitar este día?','Remove this day?'),
     text('Se quitarán las comidas pendientes del plan para ese día. No se borrarán las comidas que ya registraste.','Pending planned meals for this day will be removed. Meals you already logged will not be deleted.'),[
     {text:text('Cancelar','Cancel'),style:'cancel'},
     {text:text('Quitar día','Remove day'),onPress:()=>void remove(date,revision)},
   ]);
 };
 if(!enabled)return <Text style={{color}}>{text('El calendario todavía no está disponible.','The calendar is not available yet.')}</Text>;
 return <View style={{gap:10}}>
  <Text style={{color,fontWeight:'700'}}>{text('Elige tus días','Choose your days')}</Text>
  {window&&<Text style={{color,fontSize:12}}>{text('Zona horaria','Time zone')}: {window.calendar_context.timezone.replace(/_/g,' ')}</Text>}
  {window?.dates.map(row=>{
    const locked=busy||!!retry||!['available','removed'].includes(row.state);
    const checked=row.state==='assigned'||selected.includes(row.date);
    return <View key={row.date} style={{gap:4}}><TouchableOpacity accessibilityRole="checkbox" accessibilityState={{checked,disabled:locked}}
      disabled={locked} onPress={()=>setSelected(old=>old.includes(row.date)?old.filter(d=>d!==row.date):[...old,row.date].slice(0,7))}>
      <Text style={{color}}>{checked?'✓ ':'○ '}{showDate(row.date,es?'es':'en')}{row.state==='occupied'?text(' · Ocupado',' · Occupied'):''}</Text>
    </TouchableOpacity>
    {row.state==='assigned'&&<TouchableOpacity accessibilityRole="button" disabled={busy||!!retry}
      accessibilityLabel={text('Quitar día','Remove day')+': '+showDate(row.date,es?'es':'en')}
      onPress={()=>confirmRemove(row.date,row.version)}>
     <Text style={{color,paddingVertical:6}}>{text('Quitar día','Remove day')}</Text>
    </TouchableOpacity>}</View>;
  })}
  {!!message&&<Text accessibilityLiveRegion="polite" style={{color}}>{message}</Text>}
  {busy&&<ActivityIndicator />}
  {window&&(selected.length>0||retry)&&<TouchableOpacity accessibilityRole="button" disabled={busy} onPress={()=>void assign()}>
    <Text style={{color,fontWeight:'700'}}>{retry?text('Reintentar días sin confirmar','Retry unconfirmed dates'):text('Confirmar días','Confirm days')}</Text>
  </TouchableOpacity>}
  {missing&&saveReady&&!busy&&<TouchableOpacity accessibilityRole="button" onPress={()=>void save()}>
    <Text style={{color,fontWeight:'700'}}>{text('Guardar plan y elegir días','Save plan and choose days')}</Text>
  </TouchableOpacity>}
  {!busy&&!retry&&<TouchableOpacity accessibilityRole="button" onPress={()=>void load()}>
    <Text style={{color}}>{text('Actualizar fechas','Refresh dates')}</Text>
  </TouchableOpacity>}
 </View>;
}
