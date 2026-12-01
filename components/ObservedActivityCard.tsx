import React,{useEffect,useRef} from 'react';
import {View,Text,StyleSheet,Platform,useWindowDimensions} from 'react-native';
import {useTranslation} from 'react-i18next';
import {colors} from '@/styles/commonStyles';
import {useProgressIntelligence} from '@/hooks/useProgressIntelligence';
import {useDynamicTdee} from '@/hooks/useDynamicTdee';
import {useDailyBurnLoggedProgress} from '@/hooks/useDailyBurnLoggedProgress';
import {useWeightDisplayUnit} from '@/hooks/useWeightDisplayUnit';
import {displaySignedRateKg} from '@/utils/weightUnits';
import {observationStatus} from '@/utils/tdeePresentation';
import {dashboardBurnGuidance} from '@/utils/dashboardBurnGuidance';
import {DashboardStatInfo} from './DashboardStatInfo';
import {TdeeDashboardReviewCard} from './TdeeDashboardReviewCard';

export default function ObservedActivityCard({userId,isDark}:{userId:string;isDark:boolean}){
 const {state,loading,error:weightError}=useProgressIntelligence(userId),unit=useWeightDisplayUnit(userId),{estimate,program,loading:burnLoading,error,refresh}=useDynamicTdee(userId);
 const {i18n}=useTranslation(), es=i18n.language.startsWith('es'), label=(en:string,sp:string)=>es?sp:en;
 const {width,fontScale}=useWindowDimensions(),stacked=width<360||fontScale>1.2;
 const color=isDark?'#F1F5F9':'#2B2D42',muted=isDark?'#A0A2B8':'#6B7280',border=isDark?colors.cardBorderDark:colors.cardBorder;
 const trend=state?.dashboardJourney?.trend,rate=trend?.status==='estimated'?trend.kgPerWeek:null;
 const status=observationStatus(program,burnLoading,error),burn=status==='estimated'&&estimate?.status==='estimated'?estimate.kcalPerDay:null;
 const trendTitle=label('Weight trend','Tendencia de peso'),burnTitle='Daily Burn',checking=label('Checking…','Comprobando…');
 const trendStatus=loading?checking:weightError||!trend||!unit?label('Pending','Pendiente'):label('More weigh-ins needed','Faltan pesajes');
 const burnStatus=burnLoading?checking:status==='premium_required'?label('Premium','Premium'):label('No data','Sin datos');
 // The estimate can use a wider lookback; 14 days is the minimum span, not a counting window.
 const trendCount=trend?.count;
 const trendProgress=trendCount===undefined||weightError?null:trendCount<8
  ?label(`${trendCount} of 8 weigh-ins logged`,`${trendCount} de 8 pesajes registrados`)
  :label(`${trendCount} weigh-ins logged`,`${trendCount} pesajes registrados`);
 const trendInfo=loading?checking:[trendProgress,rate===null
  ?label('Your first and last weigh-ins need to be at least 14 days apart.','Entre tu primer y último pesaje debe haber al menos 14 días.')
  :label('Estimated rate from your check-ins.','Ritmo estimado a partir de tus pesajes.')].filter(Boolean).join('\n\n');
 const logged=useDailyBurnLoggedProgress(userId,!estimate?.trackingProgress?.diary);
 const burnInfo=dashboardBurnGuidance(program,burnLoading,error,es,weightError||loading?null:state?.dashboardJourney?.currentWeightDate,logged);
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
   <View style={styles.stat}><View style={styles.heading}><Text style={[styles.title,{color}]}>{burnTitle}</Text>{burnInfo ? <DashboardStatInfo title={burnTitle} explanation={burnInfo} isDark={isDark} ownerId={userId}/> : null}</View>
    {burn!==null?<><Text style={[styles.burn,{color}]}>{Math.round(burn)}</Text><Text style={[styles.unit,{color:muted}]}>kcal/{label('day','día')}</Text></>:<Text style={[styles.status,{color:muted}]}>{burnStatus}</Text>}
   </View>
  </View>
  <View style={[styles.footer,{borderColor:border}]}><TdeeDashboardReviewCard ownerId={userId} isDark={isDark}/></View>
 </View>;
}
const styles=StyleSheet.create({card:{marginBottom:12,padding:16,borderRadius:16,borderWidth:1,gap:12,...Platform.select({ios:{shadowColor:'#000',shadowOffset:{width:0,height:2},shadowOpacity:0.06,shadowRadius:8},android:{elevation:2}})},metrics:{flexDirection:'row',gap:16},stacked:{flexDirection:'column'},stat:{flex:1,minWidth:0},heading:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:2},title:{fontSize:14,fontWeight:'700',flexShrink:1},rate:{fontSize:25,fontWeight:'700',marginTop:2},burn:{fontSize:22,fontWeight:'600',marginTop:5},unit:{fontSize:11,marginTop:3},status:{fontSize:12,marginTop:5},divider:{width:StyleSheet.hairlineWidth,alignSelf:'stretch'},horizontalDivider:{height:StyleSheet.hairlineWidth,width:'100%'},footer:{borderTopWidth:StyleSheet.hairlineWidth,paddingTop:10}});
