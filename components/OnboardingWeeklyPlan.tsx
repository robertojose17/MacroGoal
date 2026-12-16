import React,{useCallback,useEffect,useRef,useState} from 'react';
import {ActivityIndicator,Alert,Image,ScrollView,StyleSheet,Text,TouchableOpacity,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {useFocusEffect} from 'expo-router';
import {Ionicons} from '@expo/vector-icons';
import {supabase} from '@/lib/supabase/client';
import {PremiumCheckpointInline} from '@/components/PremiumCheckpointInline';
import type {PremiumFlow} from '@/utils/premiumCheckpointContract';
import {prepareOnboardingWeekSave,type WeeklyPlanPreview} from '@/utils/onboardingWeeklyPlan';

const green='#4CAF50';
type Props={owner:string;es:boolean;onBack:()=>void;onFree:()=>void;
  onUpgrade?:(flow:PremiumFlow)=>Promise<boolean>;onGenericUpgrade?:(flow:PremiumFlow)=>Promise<boolean>;onSaved:(planId:string)=>void;resumeOnly?:boolean};
export async function verifiedWeeklyPreviewOwner(owner:string){
  const r=await supabase.auth.getSession();
  if(r.error||r.data.session?.user.id!==owner)throw Error('account_changed');
  return r.data.session.access_token;
}
function event(owner:string,name:'onboarding_plan_preview_viewed'|'onboarding_plan_unlock_clicked'|'onboarding_plan_continue_free',id?:string,flowId?:string){
  void (async()=>{
    await verifiedWeeklyPreviewOwner(owner);
    await supabase.from('analytics_events').insert({user_id:owner,event_name:name,properties:{preview_id:id??null,origin:'onboarding',...(flowId?{flow_id:flowId}:{})}});
  })().catch(()=>{});
}
export function OnboardingWeeklyPlan({owner,es,onBack,onFree,onUpgrade,onGenericUpgrade,onSaved,resumeOnly=false}:Props){
  const [preview,setPreview]=useState<WeeklyPlanPreview|null>(null);
  const [loading,setLoading]=useState(true),[problem,setProblem]=useState(false);
  const [checking,setChecking]=useState(false),[saving,setSaving]=useState(false);
  const [resume,setResume]=useState(false),[photoFailed,setPhotoFailed]=useState(false),[details,setDetails]=useState(false);
  const epoch=useRef(0),current=useRef<WeeklyPlanPreview|null>(null),afterPaywall=useRef(false),writing=useRef(false),routeBusy=useRef(false);
  const seen=useRef<string|null>(null);
  const lang=es?'es':'en';
  const stillCurrent=(c:number)=>epoch.current===c;
  const load=useCallback(async ()=>{
    const c=++epoch.current;setLoading(true);setProblem(false);setPhotoFailed(false);
    current.current=null;setPreview(null);setResume(false);setDetails(false);
    try{
      const token=await verifiedWeeklyPreviewOwner(owner);
      const r=await supabase.functions.invoke<WeeklyPlanPreview>('generate-meal-plan/onboarding-preview',{headers:{Authorization:'Bearer '+token},body:resumeOnly?{action:'resume'}:{action:'preview',language:lang}});
      await verifiedWeeklyPreviewOwner(owner);
      if(epoch.current!==c)return;
      if(r.error||!r.data||!r.data.meal||!r.data.photo||!r.data.id||(resumeOnly?!(r.data.unlocked&&r.data.days?.length===7):r.data.unlocked))throw Error('preview_unavailable');
      current.current=r.data;setPreview(r.data);
    }catch{if(epoch.current===c)setProblem(true);}
    finally{if(epoch.current===c)setLoading(false);}
  },[owner,lang,resumeOnly]);
  useEffect(()=>{void load();return ()=>{epoch.current++;};},[load]);

  const unlock=useCallback(async (expected:string)=>{
    const c=epoch.current;
    setChecking(true);
    try{
      const token=await verifiedWeeklyPreviewOwner(owner);
      const r=await supabase.functions.invoke<WeeklyPlanPreview>('generate-meal-plan/onboarding-preview',{headers:{Authorization:'Bearer '+token},body:{action:'unlock',id:expected}});
      await verifiedWeeklyPreviewOwner(owner);
      if(epoch.current!==c||current.current?.id!==expected)return;
      if(r.error||!r.data?.unlocked||r.data.id!==expected||r.data.days?.length!==7){setResume(true);return;}
      current.current=r.data;setPreview(r.data);setResume(false);
    }catch{if(epoch.current===c)setResume(true);}
    finally{if(epoch.current===c)setChecking(false);}
  },[owner]);
  useFocusEffect(useCallback(()=>{
    if(afterPaywall.current&&current.current){
      afterPaywall.current=false;
      void unlock(current.current.id);
    }
  },[unlock]));
  const upgrade=async (flow:PremiumFlow)=>{
    if(!preview||!onUpgrade||photoFailed||routeBusy.current||checking)return;
    routeBusy.current=true;
    const c=epoch.current;
    try{
      const token=await verifiedWeeklyPreviewOwner(owner);
      const r=await supabase.functions.invoke<{id:string}>('generate-meal-plan/onboarding-preview',{
        headers:{Authorization:'Bearer '+token},body:{action:'reserve',id:preview.id},
      });
      await verifiedWeeklyPreviewOwner(owner);
      if(r.error||r.data?.id!==preview.id||current.current?.id!==preview.id||epoch.current!==c){
        if(epoch.current===c)setProblem(true);
        return;
      }
      event(owner,'onboarding_plan_unlock_clicked',preview.id,flow.flowId);
      afterPaywall.current=true;
      if(!await onUpgrade(flow))afterPaywall.current=false;
    }catch{afterPaywall.current=false;}
    finally{routeBusy.current=false;}
  };
  const genericUpgrade=async (flow:PremiumFlow)=>{
    if(routeBusy.current||!onGenericUpgrade)return;
    routeBusy.current=true;
    try{await onGenericUpgrade(flow);}catch{/* The user can retry or continue free. */}
    finally{routeBusy.current=false;}
  };
  const save=async ()=>{
    if(writing.current||!preview?.unlocked)return;
    writing.current=true;setSaving(true);
    const c=epoch.current;
    try{
      await verifiedWeeklyPreviewOwner(owner);
      if(!stillCurrent(c))return;
      const {items,dates,name}=prepareOnboardingWeekSave(preview,es);
      const rpc=supabase.rpc.bind(supabase) as unknown as (fn:string,args:Record<string,unknown>)=>Promise<{data:unknown;error:unknown}>;
      // Same generated ID, including after a reload. The existing transaction returns the original receipt.
      const {data,error}=await rpc('save_complete_meal_plan_v1',{p_owner:owner,p_request_id:preview.id,p_name:name,p_description:null,
        p_start_date:dates[0],p_end_date:dates[6],p_items:items,p_goal:preview.goal??null});
      await verifiedWeeklyPreviewOwner(owner);
      if(!stillCurrent(c))return;
      if(error||data!==preview.id)throw Error('plan_save_unverified');
      onSaved(preview.id);
    }catch{
      if(stillCurrent(c))Alert.alert(es?'No se confirmó el guardado':'Could not confirm the save',es?'Puedes intentarlo de nuevo sin duplicar el plan.':'You can try again without duplicating the plan.');
    }finally{writing.current=false;if(stillCurrent(c))setSaving(false);}
  };
  const free=()=>{
    event(owner,'onboarding_plan_continue_free',preview?.id);onFree();
  };
  const number=(n:number)=>Math.round(n);
  const meal=preview?.meal;
  const offerGeneric=!!onGenericUpgrade&&!resumeOnly&&!preview?.unlocked&&(problem||photoFailed);
  const markPhotoLoaded=(id:string)=>{
    if(resumeOnly||current.current?.id!==id||seen.current===id)return;
    seen.current=id;
    event(owner,'onboarding_plan_preview_viewed',id);
  };
  return <SafeAreaView style={styles.screen} edges={['top','bottom']}>
    <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
      <View style={styles.top}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={es?'Atrás':'Back'} onPress={onBack} hitSlop={12}>
          <Ionicons name="chevron-back" size={27} color="#fff"/>
        </TouchableOpacity>
        <View style={styles.progress} />
      </View>
      <Text accessibilityRole="header" style={styles.title}>{es?'Tu plan semanal':'Your weekly plan'}</Text>
      <Text style={styles.sub}>{es?'Creado según tus metas y preferencias.':'Built around your goals and preferences.'}</Text>
      {loading?<View style={styles.state}><ActivityIndicator color={green}/><Text style={styles.sub}>{es?'Preparando tu semana…':'Preparing your week…'}</Text></View>:null}
      {problem?<View style={styles.state}><Text style={styles.sub}>{resumeOnly?(es?'Aún no pudimos confirmar acceso a tu plan. Vuelve a intentarlo.':'We couldn’t confirm access to your plan yet. Try again.'):(es?'No pudimos preparar un plan que cuadre con tus datos. Puedes seguir gratis.':'We couldn’t prepare a plan that fits your settings. You can continue for free.')}</Text>
        <TouchableOpacity accessibilityRole="button" onPress={()=>void load()}><Text style={styles.link}>{es?'Volver a intentar':'Try again'}</Text></TouchableOpacity></View>:null}
      {meal&&preview&&!loading?<>
        <Text accessibilityRole="header" style={styles.day}>{es?'Día 1':'Day 1'}</Text>
        <View style={styles.meal}>
          <View style={styles.mealTop}><View style={{flex:1}}>
            <Text style={styles.small}>{es?'COMIDA 1':'MEAL 1'}</Text>
            <Text style={styles.mealName}>{meal.title}</Text>
            <Text style={styles.sub}>{meal.grams} g · {number(meal.totals.kcal)} kcal</Text>
          </View>
          {preview.photo&&!photoFailed?
            <Image onLoad={()=>markPhotoLoaded(preview.id)} onError={()=>{if(current.current?.id===preview.id)setPhotoFailed(true);}} style={styles.photo} source={{uri:preview.photo}}
              accessibilityLabel={es?'Imagen ilustrativa del plato':'Illustration of the dish'}/>:
            <View style={styles.photoFallback}><Ionicons name="restaurant-outline" color={green} size={30}/></View>}
          </View>
          <View style={styles.macros}>
            {[number(meal.totals.protein)+' g '+(es?'proteína':'protein'),number(meal.totals.carbs)+' g carbs',number(meal.totals.fat)+' g '+(es?'grasa':'fat')].map(n=><Text style={styles.chip} key={n}>{n}</Text>)}
          </View>
          <TouchableOpacity accessibilityRole="button" accessibilityState={{expanded:details}} onPress={()=>setDetails(v=>!v)}>
            <Text style={styles.link}>{details?(es?'Ocultar receta':'Hide recipe'):(es?'Ver receta':'View recipe')}</Text>
          </TouchableOpacity>
          {details?<View style={{gap:5}}>
            {meal.ingredients.map(i=><Text key={i.label} style={styles.sub}>{i.grams} g · {i.label}</Text>)}
            {meal.steps.map((s,i)=><Text key={i} style={styles.sub}>{i+1}. {s}</Text>)}
          </View>:null}
        </View>
        {preview.unlocked?<>
          {preview.days?.map(day=><View key={day.day} style={styles.meal}>
            <Text style={styles.mealName}>{es?'Día':'Day'} {day.day} · {number(day.totals.kcal)} kcal</Text>
            {day.meals.map(m=><Text key={m.slot} style={styles.sub}>{m.title} · {number(m.totals.kcal)} kcal</Text>)}
          </View>)}
          <TouchableOpacity accessibilityRole="button" disabled={saving} onPress={()=>void save()} style={styles.primary}>
            {saving?<ActivityIndicator color="#071308"/>:<Text style={styles.primaryText}>{es?'Guardar en My Plans':'Save to My Plans'}</Text>}
          </TouchableOpacity>
        </>:<>
          {Array.from({length:preview.lockedCount},(_,i)=><View key={i} style={styles.locked}
            accessible accessibilityLabel={(es?'Comida ':'Meal ')+(i+2)+(es?', bloqueada':', locked')}>
            <Text style={styles.mealName}>{es?'Comida':'Meal'} {i+2}</Text>
            <View aria-hidden style={{flex:1,gap:7}}><View style={styles.mask}/><View style={[styles.mask,{width:'65%'}]}/></View>
            <Ionicons name="lock-closed-outline" size={21} color="#b4b4b4"/>
          </View>)}
          {!photoFailed&&!problem?<><Text style={styles.sub}>{es?'Desbloquea los 7 días y tu lista de compras.':'Unlock all 7 days and your grocery list.'}</Text>
          <PremiumCheckpointInline source="onboarding_complete" enabled={!checking}>{flow=><TouchableOpacity
            accessibilityRole="button" disabled={checking} onPress={()=>void upgrade(flow)} style={styles.primary}>
            {checking?<ActivityIndicator color="#071308"/>:<Text style={styles.primaryText}>{es?'Desbloquear mi plan semanal':'Unlock My Weekly Plan'}</Text>}
          </TouchableOpacity>}</PremiumCheckpointInline>
          {resume&&!checking?<TouchableOpacity accessibilityRole="button" onPress={()=>void unlock(preview.id)}>
            <Text style={styles.link}>{es?'¿Ya tienes Premium? Verificar acceso':'Already Premium? Check access'}</Text>
          </TouchableOpacity>:null}</>:null}
        </>}
      </>:null}
      {offerGeneric?<PremiumCheckpointInline source="onboarding_complete" enabled={true}>{flow=><TouchableOpacity
        accessibilityRole="button" onPress={()=>void genericUpgrade(flow)} style={styles.primary}>
        <Text style={styles.primaryText}>{es?'Ver opciones Premium':'See Premium options'}</Text>
      </TouchableOpacity>}</PremiumCheckpointInline>:null}
      {!resumeOnly&&!preview?.unlocked?<View style={{alignItems:'center',gap:4}}>
        <TouchableOpacity accessibilityRole="button" onPress={free} style={styles.free}>
          <Text style={styles.freeText}>{es?'Continuar gratis':'Continue Free'}</Text>
        </TouchableOpacity>
        <Text style={[styles.sub,{textAlign:'center'}]}>{es?'Crea tu propio plan y programa un día por semana.':'Create your own plan and schedule one day per week.'}</Text>
      </View>:null}
    </ScrollView>
  </SafeAreaView>;
}
const styles=StyleSheet.create({
  screen:{flex:1,backgroundColor:'#0A0A0A'},body:{padding:24,gap:14,paddingBottom:36},
  top:{flexDirection:'row',alignItems:'center',gap:14,marginBottom:5},
  progress:{flex:1,height:3,borderRadius:3,backgroundColor:green},
  title:{fontSize:31,fontWeight:'800',color:'#fff'},
  sub:{color:'#bcbcbc',fontSize:14,lineHeight:20},
  day:{fontSize:23,fontWeight:'800',color:'#fff',marginTop:7},
  small:{fontSize:12,fontWeight:'700',color:'#aaa',letterSpacing:.7},
  meal:{padding:16,borderRadius:16,backgroundColor:'#1a1a1a',gap:9},
  mealTop:{flexDirection:'row',gap:10,alignItems:'center'},
  mealName:{fontSize:17,fontWeight:'700',color:'#fff',marginVertical:4},
  photo:{width:82,height:82,borderRadius:14,backgroundColor:'#262626'},
  photoFallback:{height:82,width:82,borderRadius:14,alignItems:'center',justifyContent:'center',backgroundColor:'#262626'},
  macros:{flexDirection:'row',flexWrap:'wrap',gap:6},
  chip:{overflow:'hidden',borderRadius:8,backgroundColor:'#303030',color:'#fff',paddingHorizontal:7,paddingVertical:4,fontSize:12},
  locked:{minHeight:60,alignItems:'center',flexDirection:'row',gap:17,paddingHorizontal:16,borderRadius:15,backgroundColor:'#191919'},
  mask:{width:'90%',height:7,borderRadius:6,backgroundColor:'#343434'},
  state:{gap:16,alignItems:'flex-start',paddingVertical:15},
  primary:{minHeight:50,backgroundColor:green,borderRadius:12,justifyContent:'center',alignItems:'center',padding:9},
  primaryText:{fontSize:16,fontWeight:'800',color:'#071308',textAlign:'center'},
  free:{minHeight:44,justifyContent:'center',paddingHorizontal:12},
  freeText:{color:'#fff',fontWeight:'700',fontSize:16},link:{color:'#8bdf90',paddingVertical:7,fontWeight:'600'},
});
