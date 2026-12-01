import React,{useEffect,useRef} from 'react';
import {View,Text,StyleSheet,Platform,useWindowDimensions} from 'react-native';
import {useRouter} from 'expo-router';
import {useTranslation} from 'react-i18next';
import {colors} from '@/styles/commonStyles';
import {useProgressIntelligence} from '@/hooks/useProgressIntelligence';
import {useDynamicTdee} from '@/hooks/useDynamicTdee';
import {useWeightDisplayUnit} from '@/hooks/useWeightDisplayUnit';
import {displaySignedRateKg} from '@/utils/weightUnits';
import {observationStatus} from '@/utils/tdeePresentation';
import {automaticBurnExplanation} from '@/utils/automaticBurnExplanation';
import {dailyBurnRequirements,dashboardBurnGuidance} from '@/utils/dashboardBurnGuidance';
import {DashboardStatInfo} from './DashboardStatInfo';
import {TdeeDashboardReviewCard} from './TdeeDashboardReviewCard';

export default function ObservedActivityCard({userId,isDark}:{userId:string;isDark:boolean}){
 const {state,loading,error:weightError}=useProgressIntelligence(userId),unit=useWeightDisplayUnit(userId),{estimate,program,loading:burnLoading,error,refresh}=useDynamicTdee(userId);
 const {i18n}=useTranslation(), es=i18n.language.startsWith('es'), label=(en:string,sp:string)=>es?sp:en, router=useRouter();
 const {width,fontScale}=useWindowDimensions(),stacked=width<360||fontScale>1.2;
 const color=isDark?'#F1F5F9':'#2B2D42',muted=isDark?'#A0A2B8':'#6B7280',border=isDark?colors.cardBorderDark:colors.cardBorder;
 const trend=state?.dashboardJourney?.trend,rate=trend?.status==='estimated'?trend.kgPerWeek:null;
 const status=observationStatus(program,burnLoading,error),burn=status==='estimated'&&estimate?.status==='estimated'?estimate.kcalPerDay:null;
 const trendTitle=label('Weight trend','Tendencia de peso'),burnTitle='Daily Burn',checking=label('Checking…','Comprobando…');
 const trendStatus=loading?checking:weightError||!trend||!unit?label('Pending','Pendiente'):label('More weigh-ins needed','Faltan pesajes');
 const guidance=dashboardBurnGuidance(program,burnLoading,error,es,weightError||loading?null:state?.dashboardJourney?.currentWeightDate);
 const knownMissing=guidance.actions.length>0||(!burnLoading&&!error&&program?.premium&&program.enabled&&estimate&&
   ['insufficient_weights','insufficient_history','stale_weight','missing_intake','possible_partial_logging'].includes(estimate.reason));
 const burnStatus=burnLoading?checking:knownMissing?label('No data','Sin datos'):
   (error||!program)?label('Estimate not loaded','Estimación sin cargar'):
   !program.premium?label('Premium','Premium'):label('No estimate yet','Sin estimación todavía');
 const trendInfo=[loading?checking:rate===null?label('Requires 8 weigh-ins across at least 14 days.','Necesita 8 pesajes a lo largo de al menos 14 días.'):label('Estimated rate from your check-ins.','Ritmo estimado a partir de tus pesajes.'),trend?.start&&trend.end?`${trend.start} → ${trend.end} · ${trend.count} ${label('weigh-ins','pesajes')}`:''].filter(Boolean).join('\n\n');
 const canRefresh=!burnLoading&&(!!error||!program||estimate?.reason==='source_error');
 const requirementLines=burn===null?dailyBurnRequirements(es):[];
 const statusInfo=canRefresh
  ?label('We couldn’t check which records you’re missing yet. The steps below still apply.','Todavía no pudimos comprobar qué registros te faltan. Estos son los pasos para preparar tu estimación.')
  :guidance.lines.length?'':automaticBurnExplanation({program,loading:burnLoading,error},es);
 const burnInfo=[statusInfo,...guidance.lines,...requirementLines,burn!==null&&estimate?.coverage?`${estimate.coverage.start} → ${estimate.coverage.end} · ${estimate.coverage.loggedDays} ${label('intake days','días de ingesta')}`:'',label('This is not an intake target.','No es una meta de ingesta.')].filter(Boolean).join('\n\n');
 const openDiary=(day:string)=>router.push({pathname:'/(tabs)/(home)',params:{reviewDiaryDate:day}});
 const burnActions=guidance.actions.map(action=>({label:action.label,run:()=>action.kind==='weight'?router.push('/check-in-form'):openDiary(action.day)}));
 if(burn===null&&!burnLoading&&!guidance.actions.some(a=>a.kind==='diary')) {
  burnActions.push({label:label('Open food diary','Abrir diario de comida'),run:()=>router.push('/(tabs)/(home)')});
 }
 if(canRefresh)burnActions.push(
  {label:label('Open weight check-in','Abrir registro de peso'),run:()=>router.push('/check-in-form')},
  {label:label('Check my records','Comprobar mis registros'),run:refresh},
 );
 // One quiet retry per account after a real read error, not an entitlement or data hold.
 const retriedOwner=useRef<string|null>(null);
 useEffect(()=>{
  if(program&&!error){retriedOwner.current=null;return;}
  if(burnLoading||!error||retriedOwner.current===userId)return;
  const timer=setTimeout(()=>{retriedOwner.current=userId;refresh();},2000);
  return()=>clearTimeout(timer);
 },[userId,program,error,burnLoading,refresh]);
 return <View style={[styles.card,{backgroundColor:isDark?colors.cardDark:'#F7F8FA',borderColor:border}]}>
  <View style={[styles.metrics,stacked&&styles.stacked]}>
   <View style={styles.stat}><View style={styles.heading}><Text style={[styles.title,{color}]}>{trendTitle}</Text><DashboardStatInfo title={trendTitle} explanation={trendInfo} isDark={isDark} ownerId={userId}/></View>
    {rate!==null&&unit?<><Text style={[styles.rate,{color}]}>{`${rate>0?'+':''}${displaySignedRateKg(rate,unit).toFixed(2)}`}</Text><Text style={[styles.unit,{color:muted}]}>{unit}/{label('week','semana')}</Text></>:<Text style={[styles.status,{color:muted}]}>{trendStatus}</Text>}
   </View>
   <View style={[styles.divider,{backgroundColor:border},stacked&&styles.horizontalDivider]}/>
   <View style={styles.stat}><View style={styles.heading}><Text style={[styles.title,{color}]}>{burnTitle}</Text><DashboardStatInfo title={burnTitle} explanation={burnInfo} isDark={isDark} ownerId={userId} actions={burnActions}/></View>
    {burn!==null?<><Text style={[styles.burn,{color}]}>{Math.round(burn)}</Text><Text style={[styles.unit,{color:muted}]}>kcal/{label('day','día')}</Text></>:<Text style={[styles.status,{color:muted}]}>{burnStatus}</Text>}
   </View>
  </View>
  <View style={[styles.footer,{borderColor:border}]}><TdeeDashboardReviewCard ownerId={userId} isDark={isDark}/></View>
 </View>;
}
const styles=StyleSheet.create({card:{marginBottom:12,padding:16,borderRadius:16,borderWidth:1,gap:12,...Platform.select({ios:{shadowColor:'#000',shadowOffset:{width:0,height:2},shadowOpacity:0.06,shadowRadius:8},android:{elevation:2}})},metrics:{flexDirection:'row',gap:16},stacked:{flexDirection:'column'},stat:{flex:1,minWidth:0},heading:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:2},title:{fontSize:14,fontWeight:'700',flexShrink:1},rate:{fontSize:25,fontWeight:'700',marginTop:2},burn:{fontSize:22,fontWeight:'600',marginTop:5},unit:{fontSize:11,marginTop:3},status:{fontSize:12,marginTop:5},divider:{width:StyleSheet.hairlineWidth,alignSelf:'stretch'},horizontalDivider:{height:StyleSheet.hairlineWidth,width:'100%'},footer:{borderTopWidth:StyleSheet.hairlineWidth,paddingTop:10}});
