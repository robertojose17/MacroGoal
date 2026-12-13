import AsyncStorage from '@react-native-async-storage/async-storage';
import React,{useCallback,useMemo,useRef,useState} from 'react';
import {ActivityIndicator,Alert,ScrollView,Text,TouchableOpacity,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {useFocusEffect,useLocalSearchParams,useRouter} from 'expo-router';
import {useColorScheme} from '@/hooks/useColorScheme';
import {usePremium} from '@/hooks/usePremium';
import {supabase} from '@/lib/supabase/client';
import {getAppLocale} from '@/lib/localization';
import {planningAccessFor,planningUpgrade} from '@/utils/weeklyPremiumAccess';
import {buildStarterWeek,starterWeekConflicts} from '@/utils/weeklyMenu';
import {commitPlanningDay,planningDateDisplay,planningLocalDate,planningWeekDates,type PlanningRpc} from '@/utils/planningCalendar';
import {saveCompleteMealPlan} from '@/utils/saveCompleteMealPlan';
import {weeklyPlanningDemo,type WeeklyPlanningDisplayDay} from '@/utils/weeklyPlanningDemo';

const rpc=supabase.rpc.bind(supabase) as unknown as PlanningRpc;
const slots=['breakfast','lunch','dinner','snack'] as const;
const receiptKey=(owner:string,date:string)=>'@macrogoal:starter-week-v1:'+owner+':'+date;
const planIdPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const names={en:['Breakfast','Lunch','Dinner','Snack'],es:['Desayuno','Almuerzo','Cena','Merienda']};
type Progress={owner:string; start:string;planId:string;scheduled:string[]};
export default function WeeklyPlanPreview() {
  const router=useRouter();
  const {mode}=useLocalSearchParams();
  const locale=getAppLocale(),es=/^es/i.test(locale),dark=useColorScheme()==='dark';
  const access=usePremium();
  useFocusEffect(useCallback(()=>{void access.refreshPremiumStatus();},[access.refreshPremiumStatus]));
  const paid=!!access.ownerId&&access.isPremium&&!access.error;
  if(mode==='live' && paid) return <LiveStarterWeek access={access}/>;
  return <SampleWeek paid={paid} loading={access.loading} onContinue={()=>{
    if(paid)router.push({pathname:'/weekly-plan-preview',params:{mode:'live'}});
    else router.push(planningUpgrade('week'));
  }} locale={locale} es={es} dark={dark}/>;
}

function SampleWeek({paid,loading,onContinue,locale,es,dark}:{
  paid:boolean;loading:boolean;onContinue:()=>void;locale:string;es:boolean;dark:boolean;
}) {
  const router=useRouter();
  const [selected,setSelected]=useState(0);
  const dates=useMemo(()=>planningWeekDates(0,new Date(2026,0,5)),[]);
  const days=useMemo(()=>weeklyPlanningDemo(es),[es]);
  return <WeeklyPlanningView demo locale={locale} es={es} dark={dark} dates={dates} selected={selected}
    onSelect={setSelected} day={days[selected]} onBack={()=>router.back()} busy={false} loading={loading}
    title={es?'Semana de ejemplo':'Sample Week'}
    label={es?'Lunes a domingo':'Monday to Sunday'}
    actionLabel={paid ? (es?'Abrir mi plan semanal':'Open My Weekly Plan') : (es?'Ver beneficios Premium':'See Premium Benefits')}
    onAction={onContinue}/>;
}

function LiveStarterWeek({access}:{access:ReturnType<typeof usePremium>}) {
  const router=useRouter();
  const locale=getAppLocale(),es=/^es/i.test(locale),dark=useColorScheme()==='dark';
  const accessRef=useRef(access);accessRef.current=access;
  const [offset,setOffset]=useState(0);
  const [anchor]=useState(()=>new Date());
  const [selected,setSelected]=useState(0);
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState<Progress|null>(null);
  const running=useRef(false), focused=useRef(false);
  const receiptRef=useRef<Progress|null>(null);
  const baseOffset=planningLocalDate(anchor)===planningWeekDates(0,anchor)[0]?0:1;
  const dates=useMemo(()=>planningWeekDates(baseOffset+offset,anchor),[anchor,baseOffset,offset]);
  const days=useMemo(()=>buildStarterWeek(dates,es),[dates,es]);
  const day=days[selected];
  useFocusEffect(useCallback(()=>{
    focused.current=true;
    return ()=>{focused.current=false;};
  },[]));
  const dateLabel=(d:string)=>planningDateDisplay(d).toLocaleDateString(locale,{month:'short',day:'numeric'});
  const ownerProgress=progress&&access.ownerId===progress.owner&&progress.start===dates[0]?progress:null;
  const title=es?'Semana alta en proteína':'High-Protein Week';
  const requestWeek=async()=>{
    if(running.current||access.loading)return;
    let owner:string;
    try{
      const {data,error}=await supabase.auth.getUser();
      if(error||!data.user||!focused.current)throw Error('account_changed');
      owner=data.user.id;
      if(!planningAccessFor(accessRef.current,owner)){router.push(planningUpgrade('week'));return;}
    }catch{Alert.alert(es?'No pudimos verificar tu acceso':'Could not verify your access',es?'Inténtalo otra vez.':'Please try again.');return;}
    if(running.current)return;
    Alert.alert(es?'¿Programar esta semana?':'Schedule this week?',
      dateLabel(dates[0])+' – '+dateLabel(dates[6]),
      [{text:es?'Cancelar':'Cancel',style:'cancel'}, {text:es?'Programar':'Schedule',onPress:()=>void applyWeek(owner)}]);
  };
  const applyWeek=async(owner:string)=>{
    if(running.current)return;
    running.current=true;
    setBusy(true);
    const current=()=>focused.current&&accessRef.current.ownerId===owner&&accessRef.current.isPremium;
    let run=receiptRef.current?.owner===owner&&receiptRef.current.start===dates[0]?receiptRef.current:null;
    const selectedWeek=days;
    try{
      if(dates[0]<planningLocalDate(new Date())||!current()||!planningAccessFor(accessRef.current,owner))throw Error('weekly_date_changed');
      const {data,error}=await supabase.from('day_plan_assignments').select('date,meal_plan_id')
        .eq('user_id',owner).gte('date',dates[0]).lte('date',dates[6]);
      if(error||!data||!current())throw Error('weekly_assignments_unavailable');
      if(!run){
        try{
          const saved=JSON.parse((await AsyncStorage.getItem(receiptKey(owner,dates[0])))??'null');
          if(saved && typeof saved.planId==='string' && planIdPattern.test(saved.planId) && Array.isArray(saved.scheduled)){
            const existingPlan=await supabase.from('meal_plans').select('id').eq('id',saved.planId).eq('user_id',owner).maybeSingle();
            if(existingPlan.error)throw existingPlan.error;
            if(existingPlan.data)run={owner,start:dates[0],planId:saved.planId,
              scheduled:dates.filter(d=>saved.scheduled.includes(d)&&data.some(row=>row.date===d&&row.meal_plan_id===saved.planId))};
          }
        }catch{throw Error('weekly_progress_unavailable');}
      }
      if(!current())throw Error('account_changed');
      const blocked=starterWeekConflicts(dates,data,run?.planId??null);
      if(blocked.length){
        Alert.alert(es?'Ya tienes planes en esta semana':'This week already has plans',
          (es?'No cambiamos tus comidas. Elige otra semana o revisa estas fechas en Plans: ':'Nothing was replaced. Choose another week or review these dates in Plans: ')+blocked.map(dateLabel).join(', '));
        return;
      }
      if(!run){
        const receipt=await saveCompleteMealPlan(owner,{name:title,description:null,startDate:dates[0],endDate:dates[6],
          items:selectedWeek.flatMap(d=>d.items)},undefined,current);
        // Keep existing idempotency key for an identical preview/save across restarts.
        run={owner,start:dates[0],planId:receipt.id,scheduled:[]};
        await AsyncStorage.setItem(receiptKey(owner,dates[0]),JSON.stringify({planId:run.planId,scheduled:[]}));
      }
      receiptRef.current=run;
      setProgress(run);
      const original=new Map(data.map(row=>[row.date,row.meal_plan_id]));
      for(const date of dates){
        if(run.scheduled.includes(date))continue;
        if(!current())throw Error('account_changed');
        const planId=run.planId;
        if(original.get(date)!==planId)await commitPlanningDay(owner,date,planId,null,'assign',rpc);
        if(!current())throw Error('account_changed');
        await commitPlanningDay(owner,date,planId,planId,'schedule',rpc);
        run={...run,scheduled:[...run.scheduled,date]};
        receiptRef.current=run;
        setProgress(run);
        await AsyncStorage.setItem(receiptKey(owner,dates[0]),JSON.stringify({planId:run.planId,scheduled:run.scheduled}));
      }
    }catch{
      if(current())Alert.alert(es?'No se terminaron de programar todas las fechas':'Not all days were scheduled',
        es?'Se respetaron las fechas ya confirmadas. Puedes reintentar las pendientes.':'Confirmed days were kept. You can retry the remaining dates.');
    }finally{running.current=false;if(focused.current)setBusy(false);}
  };
  const openGrocery=()=>{
    if(!ownerProgress||ownerProgress.scheduled.length!==7)return;
    router.push({pathname:'/meal-plan-grocery',params:{selections:JSON.stringify(dates.map(date=>({date,planId:ownerProgress.planId}))),
      rangeLabel:dateLabel(dates[0])+' – '+dateLabel(dates[6]),preparedPortions:'true'}});
  };
  return <WeeklyPlanningView demo={false} locale={locale} es={es} dark={dark} dates={dates} selected={selected}
    onSelect={setSelected} day={day} onBack={()=>router.back()} busy={busy} loading={access.loading} title={title}
    label={dateLabel(dates[0])+' – '+dateLabel(dates[6])}
    onPrevious={offset>0?()=>setOffset(o=>o-1):undefined} onNext={offset<4?()=>setOffset(o=>o+1):undefined}
    progress={ownerProgress?.scheduled.length}
    actionLabel={ownerProgress?.scheduled.length===7?(es?'Ver lista de compras':'View Grocery List'):
      ownerProgress?.scheduled.length?(es?'Programar días pendientes':'Finish Scheduling'):
      es?'Programar mi semana':'Schedule My Week'}
    onAction={ownerProgress?.scheduled.length===7?openGrocery:()=>void requestWeek()}/>;
}

function WeeklyPlanningView({demo,locale,es,dark,dates,selected,onSelect,day,title,label,onBack,busy,loading,
  onPrevious,onNext,progress,actionLabel,onAction}:{
  demo:boolean;locale:string;es:boolean;dark:boolean;dates:readonly string[];selected:number;onSelect:(i:number)=>void;
  day:WeeklyPlanningDisplayDay;title:string;label:string;onBack:()=>void;busy:boolean;loading:boolean;
  onPrevious?:()=>void;onNext?:()=>void;progress?:number;actionLabel:string;onAction:()=>void;
}) {
  const fg=dark?'#F4F6F5':'#132720', dim=dark?'#A9C1B9':'#4E625B', card=dark?'#172A24':'#EEF8F3';
  return <SafeAreaView style={{flex:1,backgroundColor:dark?'#0D1713':'#FFFFFF'}}>
    <ScrollView contentContainerStyle={{padding:18,gap:12}}>
      <TouchableOpacity accessibilityRole="button" onPress={onBack} disabled={busy}><Text style={{color:fg,paddingVertical:8}}>‹ {es?'Atrás':'Back'}</Text></TouchableOpacity>
      <Text style={{color:dark?'#80EBDB':'#096B5B',fontWeight:'800'}}>{demo?'DEMO':'PREMIUM'}</Text>
      <Text accessibilityRole="header" style={{color:fg,fontSize:29,fontWeight:'800'}}>{title}</Text>
      <Text style={{color:dim}}>{demo
        ? (es?'Los nombres, las porciones y los valores nutricionales son ficticios. No se guardan ni se programan.':'Meal names, portions, and nutrition values are fictional. Nothing here is saved or scheduled.')
        : (es?'Cuando programes tus comidas, aparecerán en Food listas para marcar.':'After you schedule your meals, they appear in Food, ready to check off.')}</Text>
      <View style={{flexDirection:'row',alignItems:'center',justifyContent:demo?'center':'space-between'}}>
        {!demo&&<TouchableOpacity accessibilityLabel={es?'Semana anterior':'Previous week'} accessibilityRole="button" disabled={busy||!onPrevious} onPress={onPrevious}><Text style={{color:fg,opacity:onPrevious?1:0.25,fontSize:24,paddingHorizontal:8}}>‹</Text></TouchableOpacity>}
        <Text style={{color:fg,fontWeight:'700'}}>{label}</Text>
        {!demo&&<TouchableOpacity accessibilityLabel={es?'Próxima semana':'Next week'} accessibilityRole="button" disabled={busy||!onNext} onPress={onNext}><Text style={{color:fg,opacity:onNext?1:0.25,fontSize:24,paddingHorizontal:8}}>›</Text></TouchableOpacity>}
      </View>
      <View style={{flexDirection:'row',gap:4}}>
        {dates.map((date,i)=><TouchableOpacity key={date} accessibilityRole="button" accessibilityState={{selected:i===selected}} onPress={()=>onSelect(i)}
          style={{flex:1,minHeight:44,borderRadius:8,backgroundColor:i===selected?'#07665A':card,alignItems:'center',justifyContent:'center'}}>
          <Text style={{color:i===selected?'#fff':fg,fontSize:11,fontWeight:'600'}}>{planningDateDisplay(date).toLocaleDateString(locale,{weekday:'short'})}</Text>
        </TouchableOpacity>)}
      </View>
      <Text style={{color:fg,fontWeight:'700'}}>{Math.round(day.totals.kcal)} kcal · {Math.round(day.totals.protein)}g P · {Math.round(day.totals.carbs)}g C · {Math.round(day.totals.fats)}g {es?'G':'F'}</Text>
      <Text style={{color:dim,fontSize:12}}>{demo?(es?'Totales ficticios de la demo.':'Fictional demo totals.'):(es?'Menú con porciones fijas. No ajustado a tus metas.':'Menu with fixed portions. Not tailored to your targets.')}</Text>
      {slots.map((slot,i)=><View key={slot} style={{backgroundColor:card,borderRadius:12,padding:13,gap:4}}>
        <Text style={{color:fg,fontSize:16,fontWeight:'800'}}>{names[es?'es':'en'][i]}</Text>
        {day.items.filter(item=>item.meal_type===slot).map((item,index)=><Text key={index} style={{color:dim}}>{item.food_name} · {item.grams} g</Text>)}
      </View>)}
    </ScrollView>
    <View style={{paddingHorizontal:18,paddingTop:10,gap:6}}>
      {!demo&&progress!==undefined&&<Text style={{color:dim}}>{progress}/7 {es?'días programados':'days scheduled'}</Text>}
      <TouchableOpacity accessibilityRole="button" disabled={loading||busy}
        onPress={onAction}
        style={{backgroundColor:'#07665A',borderRadius:12,minHeight:50,alignItems:'center',justifyContent:'center',opacity:(loading||busy)?0.6:1}}>
        {loading||busy?<ActivityIndicator color="#fff"/>:<Text style={{color:'#fff',fontWeight:'800'}}>{actionLabel}</Text>}
      </TouchableOpacity>
    </View>
  </SafeAreaView>;
}
