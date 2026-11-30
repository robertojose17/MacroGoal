import React from 'react';
import {View,Text,Pressable,StyleSheet,Platform,useWindowDimensions} from 'react-native';
import {useRouter} from 'expo-router';
import {useTranslation} from 'react-i18next';
import {colors} from '@/styles/commonStyles';
import {useProgressIntelligence} from '@/hooks/useProgressIntelligence';
import {useDynamicTdee} from '@/hooks/useDynamicTdee';
import {useWeightDisplayUnit} from '@/hooks/useWeightDisplayUnit';
import {displaySignedRateKg} from '@/utils/weightUnits';
import {observationStatus} from '@/utils/tdeePresentation';
import {automaticBurnExplanation} from '@/utils/automaticBurnExplanation';
import {DashboardStatInfo} from './DashboardStatInfo';
import {TdeeDashboardReviewCard} from './TdeeDashboardReviewCard';

export default function ObservedActivityCard({userId,isDark}:{userId:string;isDark:boolean}){
 const {state,loading,error:weightError}=useProgressIntelligence(userId),unit=useWeightDisplayUnit(userId),{estimate,program,loading:burnLoading,error}=useDynamicTdee(userId);
 const {i18n}=useTranslation(), es=i18n.language.startsWith('es'), label=(en:string,sp:string)=>es?sp:en, router=useRouter();
 const {width,fontScale}=useWindowDimensions(),stacked=width<360||fontScale>1.2;
 const color=isDark?'#F1F5F9':'#2B2D42',muted=isDark?'#A0A2B8':'#6B7280',border=isDark?colors.cardBorderDark:colors.cardBorder;
 const trend=state?.dashboardJourney?.trend,rate=trend?.status==='estimated'?trend.kgPerWeek:null;
 const status=observationStatus(program,burnLoading,error),burn=status==='estimated'&&estimate?.status==='estimated'?estimate.kcalPerDay:null;
 const trendTitle=label('Weight trend','Tendencia de peso'),burnTitle='Daily Burn',checking=label('Checking…','Comprobando…');
 const trendStatus=loading?checking:weightError||!trend||!unit?label('Pending','Pendiente'):label('More weigh-ins needed','Faltan pesajes');
 const needs=!burnLoading&&!error&&program?.premium&&program.enabled?estimate?.dataNeeds:undefined;
 const knownMissing=!!needs||(!burnLoading&&!error&&program?.premium&&program.enabled&&estimate&&
   ['insufficient_weights','insufficient_history','stale_weight','missing_intake','possible_partial_logging'].includes(estimate.reason));
 const burnStatus=burnLoading?checking:knownMissing?label('No data','Sin datos'):
   (error||!program)?label('Check pending','Consulta pendiente'):
   !program.premium?label('Premium','Premium'):label('No estimate yet','Sin estimación todavía');
 const trendInfo=[loading?checking:rate===null?label('Requires 8 weigh-ins across at least 14 days.','Necesita 8 pesajes a lo largo de al menos 14 días.'):label('Estimated rate from your check-ins.','Ritmo estimado a partir de tus pesajes.'),trend?.start&&trend.end?`${trend.start} → ${trend.end} · ${trend.count} ${label('weigh-ins','pesajes')}`:''].filter(Boolean).join('\n\n');
 const burnInfo=[automaticBurnExplanation({program,loading:burnLoading,error},es),burn!==null&&estimate?.coverage?`${estimate.coverage.start} → ${estimate.coverage.end} · ${estimate.coverage.loggedDays} ${label('intake days','días de ingesta')}`:'',label('This is not an intake target.','No es una meta de ingesta.')].filter(Boolean).join('\n\n');
 const openDiary=(day:string)=>router.push({pathname:'/(tabs)/(home)',params:{reviewDiaryDate:day}});
 return <View style={[styles.card,{backgroundColor:isDark?colors.cardDark:'#F7F8FA',borderColor:border}]}>
  <View style={[styles.metrics,stacked&&styles.stacked]}>
   <View style={styles.stat}><View style={styles.heading}><Text style={[styles.title,{color}]}>{trendTitle}</Text><DashboardStatInfo title={trendTitle} explanation={trendInfo} isDark={isDark} ownerId={userId}/></View>
    {rate!==null&&unit?<><Text style={[styles.rate,{color}]}>{`${rate>0?'+':''}${displaySignedRateKg(rate,unit).toFixed(2)}`}</Text><Text style={[styles.unit,{color:muted}]}>{unit}/{label('week','semana')}</Text></>:<Text style={[styles.status,{color:muted}]}>{trendStatus}</Text>}
   </View>
   <View style={[styles.divider,{backgroundColor:border},stacked&&styles.horizontalDivider]}/>
   <View style={styles.stat}><View style={styles.heading}><Text style={[styles.title,{color}]}>{burnTitle}</Text><DashboardStatInfo title={burnTitle} explanation={burnInfo} isDark={isDark} ownerId={userId}/></View>
    {burn!==null?<><Text style={[styles.burn,{color}]}>{Math.round(burn)}</Text><Text style={[styles.unit,{color:muted}]}>kcal/{label('day','día')}</Text></>:<Text style={[styles.status,{color:muted}]}>{burnStatus}</Text>}
   </View>
  </View>
  {needs?.kind==='diary'&&<View style={styles.guidance}>
   <Text style={{color,fontWeight:'600'}}>{needs.action==='complete'
    ? label(`Complete ${needs.dates.length} missing diary ${needs.dates.length===1?'day':'days'}`,`Completa ${needs.dates.length} ${needs.dates.length===1?'día pendiente':'días pendientes'} del diario`)
    : label(`Review ${needs.dates.length} diary ${needs.dates.length===1?'day':'days'}`,`Revisa ${needs.dates.length} ${needs.dates.length===1?'día':'días'} del diario`)}</Text>
   <Text style={{color:muted}}>{label('Select a date. Only add food you actually ate.','Elige una fecha. Añade solo lo que de verdad comiste.')}</Text>
   <View style={styles.dates}>{needs.dates.map(day=><Pressable key={day} accessibilityRole="button" accessibilityLabel={label(`Open diary for ${day}`,`Abrir diario del ${day}`)} onPress={()=>openDiary(day)} style={styles.link}><Text style={{color:colors.primary}}>{new Date(day+'T12:00:00').toLocaleDateString(es?'es':'en',{month:'short',day:'numeric'})}</Text></Pressable>)}</View>
  </View>}
  {needs?.kind==='weigh_in'&&<View style={styles.guidance}>
   <Text style={{color,fontWeight:'600'}}>{label(`Log at least ${needs.minimumNewDates} more ${needs.minimumNewDates===1?'weigh-in':'weigh-ins'}`,`Registra al menos ${needs.minimumNewDates} ${needs.minimumNewDates===1?'pesaje adicional':'pesajes adicionales'}`)}</Text>
   {needs.distributed&&<Text style={{color:muted}}>{label('Use distinct days: aim for 2 weigh-ins per week, over at least 21 days.','Usa días distintos: registra 2 pesajes por semana, a lo largo de al menos 21 días.')}{needs.minimumExtraSpanDays>0?label(` Your history needs ${needs.minimumExtraSpanDays} more days of coverage.`,` Tu historial necesita ${needs.minimumExtraSpanDays} días más de cobertura.`):''}</Text>}
   <Pressable accessibilityRole="button" onPress={()=>router.push('/check-in-form')} style={styles.link}><Text style={{color:colors.primary}}>{label('Log weight','Registrar peso')}</Text></Pressable>
  </View>}
  <View style={[styles.footer,{borderColor:border}]}><TdeeDashboardReviewCard ownerId={userId} isDark={isDark}/></View>
 </View>;
}
const styles=StyleSheet.create({card:{marginBottom:12,padding:16,borderRadius:16,borderWidth:1,gap:12,...Platform.select({ios:{shadowColor:'#000',shadowOffset:{width:0,height:2},shadowOpacity:0.06,shadowRadius:8},android:{elevation:2}})},metrics:{flexDirection:'row',gap:16},stacked:{flexDirection:'column'},stat:{flex:1,minWidth:0},heading:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:2},title:{fontSize:14,fontWeight:'700',flexShrink:1},rate:{fontSize:25,fontWeight:'700',marginTop:2},burn:{fontSize:22,fontWeight:'600',marginTop:5},unit:{fontSize:11,marginTop:3},status:{fontSize:12,marginTop:5},divider:{width:StyleSheet.hairlineWidth,alignSelf:'stretch'},horizontalDivider:{height:StyleSheet.hairlineWidth,width:'100%'},footer:{borderTopWidth:StyleSheet.hairlineWidth,paddingTop:10},guidance:{gap:4},dates:{flexDirection:'row',flexWrap:'wrap',columnGap:10},link:{minHeight:44,justifyContent:'center',paddingHorizontal:4}});
