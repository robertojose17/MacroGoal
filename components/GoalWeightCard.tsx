import React from 'react';
import {View,Text,StyleSheet,ActivityIndicator,Platform,useWindowDimensions} from 'react-native';
import {LinearGradient} from 'expo-linear-gradient';
import {useTranslation} from 'react-i18next';
import {useRouter} from 'expo-router';
import {colors} from '@/styles/commonStyles';
import {useProgressIntelligence} from '@/hooks/useProgressIntelligence';
import {useWeightDisplayUnit} from '@/hooks/useWeightDisplayUnit';
import {displaySignedRateKg} from '@/utils/weightUnits';
import {WeightProgressMiniChart} from './ProgressCard';
import {DashboardStatInfo} from './DashboardStatInfo';
import {dashboardGoalArrival,localCalendarDate,type SavedGoalPace} from '@/utils/dashboardArrivalEstimate';
import {goalWeightCardMetrics,verifiedRestartBaseline,type RestartBaselineProfile} from '@/utils/canonicalGoalWeight';
const PRIMARY='#5B9AA8',CHART_HEIGHT=120;
interface GoalWeightCardProps{userId:string;isDark:boolean;savedPlan?:SavedGoalPace|null;restartProfile?:RestartBaselineProfile|null}
/** Saved setup data is labeled separately from owner-scoped, observed check-ins. */
export default function GoalWeightCard({userId,isDark,savedPlan,restartProfile}:GoalWeightCardProps){
 const {width,fontScale}=useWindowDimensions(),stacked=width<360||fontScale>1.2;
 const {state,loading}=useProgressIntelligence(userId),unit=useWeightDisplayUnit(userId),{t,i18n}=useTranslation(),es=i18n.language.startsWith('es');
 const router=useRouter();
 const d=state?.dashboardJourney,bg=isDark?colors.cardDark:'#F7F8FA',border=isDark?colors.cardBorderDark:colors.cardBorder,text=isDark?'#F1F5F9':'#2B2D42',muted=isDark?'#A0A2B8':'#6B7280',track=isDark?'rgba(255,255,255,0.08)':'#E5E7EB';
 const format=(v:number|null|undefined)=>v==null||!unit?'--':Number(displaySignedRateKg(v,unit).toFixed(1)).toString();
 const useRestartBaseline=verifiedRestartBaseline(d,userId,restartProfile);
 const metrics=goalWeightCardMetrics(d,useRestartBaseline);
 const start=metrics.start?.kg,current=metrics.currentKg,goal=metrics.goalKg;
 const {percent,remainingKg:remaining,reached}=metrics;
 const arrival=dashboardGoalArrival(d,localCalendarDate(new Date()),userId,savedPlan,useRestartBaseline);
 const arrivalText=(arrival.status==='estimated'||arrival.status==='planned')?new Date(arrival.date+'T12:00:00').toLocaleDateString(es?'es':'en',{month:'short',day:'numeric',year:'numeric'}):arrival.status==='reached'?(es?'Objetivo alcanzado':'Goal reached'):(es?'Por estimar':'Not yet estimated');
 const actionText=(en:string,sp:string)=>es?sp:en;
 const needFirst=!d?.points.length&&!!d?.journeyStartDate;
 const trend=d?.trend,more=Math.max(0,8-(trend?.count??0));
 const recordSpan=trend?.start&&trend.end?((Date.parse(trend.end)-Date.parse(trend.start))/86400000):0;
 const moreDays=Math.max(0,14-recordSpan);
 const arrivalGuidance=arrival.status!=='unavailable'?'':arrival.reason==='direction'
  ?actionText('Your recorded trend is not moving toward the goal yet. Keep logging your actual weight.','La tendencia todavía no se acerca a tu meta. Sigue registrando tu peso real.')
  :arrival.reason==='horizon'||arrival.reason==='past'
  ?actionText('Your current trend does not support a useful arrival date. Log your next weigh-in when you measure your weight.','Tu tendencia actual no permite dar una fecha útil. Registra tu próximo pesaje cuando te peses.')
  :d?.journeyStartDate&&d.goalWeightKg!==null
   ?[more>0?actionText(`Log at least ${more} more ${more===1?'weigh-in':'weigh-ins'} on different days.`,`Registra al menos ${more} ${more===1?'pesaje adicional':'pesajes adicionales'} en días distintos.`):'',
     moreDays>0?actionText(`The records need at least ${moreDays} more ${moreDays===1?'day':'days'} of coverage.`,`Los registros necesitan al menos ${moreDays} ${moreDays===1?'día más':'días más'} de cobertura.`):'',
     more===0&&moreDays===0?actionText('Log a current weigh-in and keep weighing in throughout the week.','Registra un pesaje reciente y sigue pesándote durante la semana.'):''].filter(Boolean).join(' ')
   :'';
 const infoActions=needFirst||arrivalGuidance?[{label:actionText('Log weight','Registrar peso'),run:()=>router.push('/check-in-form')}]:[];
 const details=[arrivalGuidance,useRestartBaseline?(es?'El nuevo inicio usa el peso que guardaste al reiniciar. Los pesajes muestran tus cambios a partir de esa fecha.':'The restarted journey uses the starting weight you entered. Check-ins show your changes from that date onward.'):(es?'El punto de partida guardado se muestra hasta que registres tu primer pesaje desde el inicio de tu recorrido.':'Your saved starting point is shown until you log your first weigh-in on or after your journey started.'),`${es?'Actual':'Current'}: ${format(current)} ${unit??''}${current!==null&&d?.currentWeightDate?' · '+d.currentWeightDate:''}`,!d?.points.length?(es?'Para ver tu primer pesaje en la gráfica, regístralo en Check-ins.':'Log a weight in Check-ins to see your first recorded weigh-in on the chart.'):'',metrics.start?(metrics.baseline?(es?'Punto de partida guardado: ':'Saved starting point: '):(es?'Pesaje inicial: ':'Starting weigh-in: '))+metrics.start.date:d?.journeyStartDate?(es?'No hay pesajes desde el inicio de tu recorrido.':'No weigh-ins recorded since your journey started.'):(es?'No se pudo confirmar la fecha de inicio.':'The journey start date could not be confirmed.'),es?'La barra muestra el progreso registrado hacia tu objetivo. No verifica si vas al ritmo previsto.':'The bar shows recorded progress toward your goal. It does not verify whether you are on schedule.',es?'La fecha según el plan usa el ritmo guardado, no una predicción. Llegada según tu progreso: estimación condicional si continúa el ritmo observado, no una promesa ni una meta de ingesta. Requiere pesajes recientes suficientes y una tendencia hacia el objetivo. Se omiten fechas pasadas y horizontes mayores a 365 días; ese límite es de presentación, no clínico. La línea turquesa une pesajes registrados; la referencia horizontal verde es tu objetivo guardado, no una predicción.':'A planned date uses your saved pace, not a prediction. Arrival based on your progress is a conditional estimate if the observed pace continues, not a promise or an intake target. It requires enough recent weigh-ins and a trend toward the goal. Past dates and horizons over 365 days are omitted; this is a presentation limit, not a clinical rule. The teal chart line connects recorded weights; the green horizontal reference is your saved goal, not a forecast.'].filter(Boolean).join('\n\n');
 return <View style={[styles.card,{backgroundColor:bg,borderColor:border}]}>
  <View style={styles.headerRow}><View style={styles.titleRow}><Text style={[styles.title,{color:text}]}>{t('goalWeightCard.title')}</Text><DashboardStatInfo title={t('goalWeightCard.title')} explanation={details} isDark={isDark} ownerId={userId} actions={infoActions}/></View><View style={[styles.badge,{backgroundColor:reached?'rgba(80,180,120,0.12)':'rgba(91,154,168,0.10)'}]}><Text style={[styles.badgeText,{color:reached?'#3E9965':PRIMARY}]}>{reached?(es?'✓ OBJETIVO':'✓ GOAL REACHED'):percent===null?'—':(es?'PROGRESO':'PROGRESS')}</Text></View></View>
  {loading?<ActivityIndicator color={PRIMARY}/>:<View style={[styles.bodyRow,{marginBottom:4},stacked&&{flexDirection:'column',gap:14}]}>
   <View style={[styles.leftColumn,stacked&&{flex:0,paddingRight:0}]}>
    <View style={styles.weightHorizontalRow}><Text style={[styles.weightInlineValue,{color:text}]}>{format(start)} {unit??''}</Text><Text style={[styles.weightArrow,{color:muted}]}> → </Text><Text style={[styles.weightInlineValue,{color:PRIMARY}]}>{format(goal)} {unit??''}</Text></View>
    <View style={styles.progressSection}><View style={styles.barRow}><View style={[styles.track,{backgroundColor:track,flex:1}]}>{percent!==null&&<><LinearGradient colors={['#5B9AA8','#7BC8D4']} start={{x:0,y:0}} end={{x:1,y:0}} style={[styles.fill,{width:`${percent}%`}]}/><View style={[styles.progressDot,{left:`${percent}%`,borderColor:bg}]}/></>}</View><Text style={styles.pctText}>{percent===null?'--':`${percent}%`}</Text></View><Text style={[styles.lbsToGo,{color:muted}]}>{reached?t('goalWeightCard.goalReached'):remaining===null||!unit?'--':`${format(remaining)} ${unit} ${es?'para el objetivo':'to goal'}`}</Text></View>
    <View style={styles.estSection}><View style={styles.estCell}><Text style={[styles.estLabel,{color:muted}]}>{arrival.status==='planned'?(es?'Fecha según el plan':'Planned arrival'):t('goalWeightCard.estArrival')}</Text><Text style={[styles.estDate,{color:(arrival.status==='estimated'||arrival.status==='planned')?text:muted}]}>{arrivalText}</Text></View></View>
   </View><View style={[styles.chartColumn,stacked&&{flex:0,width:'100%'}]}><WeightProgressMiniChart userId={userId} isDark={isDark} height={CHART_HEIGHT} state={state} displayUnit={unit} baseline={metrics.baseline}/>{metrics.baseline&&unit&&!d?.points.some(p=>p.date===metrics.baseline?.date&&p.kg===metrics.baseline?.kg)&&<Text style={[styles.baselineLegend,{color:muted}]}>{es?'○ Punto de partida':'○ Starting point'}</Text>}</View>
  </View>}
 </View>;
}
const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.06,
        shadowRadius: 8,
      },
      android: { elevation: 2 },
    }),
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
    flexWrap: 'wrap',
    gap: 6,
  },
  titleRow: {flexDirection:'row',alignItems:'center',flexShrink:1},
  title: { fontSize: 16, fontWeight: '700', flexShrink:1 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  badgeText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },
  // Two-column body
  bodyRow: {
    flexDirection: 'row',
    minHeight: CHART_HEIGHT,
    alignItems: 'stretch',
  },
  leftColumn: {
    flex: 1,
    paddingRight: 12,
    minWidth:0,
    justifyContent: 'space-between',
    gap: 5,
  },
  chartColumn: {
    flex: 1,
    minWidth: 110,
    justifyContent: 'center',
  },
  // Weight row (start → goal, horizontal)
  weightHorizontalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  weightInlineValue: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  weightInlineUnit: {
    fontSize: 16,
    fontWeight: '700',
  },
  weightArrow: {
    fontSize: 14,
    fontWeight: '400',
    paddingHorizontal: 2,
  },
  // Progress bar section
  progressSection: {
    gap: 3,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  track: {
    height: 6,
    borderRadius: 6,
    overflow: 'visible',
    position: 'relative',
  },
  fill: { height: '100%', borderRadius: 6 },
  progressDot: {
    position: 'absolute',
    top: -4,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#5B9AA8',
    borderWidth: 2,
    marginLeft: -7,
  },
  pctText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#5B9AA8',
    minWidth: 30,
    textAlign: 'right',
  },
  lbsToGo: {
    fontSize: 11,
    fontWeight: '500',
  },
  // Estimated arrival + loss speed row
  estSection: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  estCell: {
    flex: 1,
    gap: 2,
  },
  estLabel: {
    fontSize: 9,
    fontWeight: '600',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  baselineLegend: { fontSize: 10, marginTop: -5, textAlign: 'center' },
  estDate: {
    fontSize: 12,
    fontWeight: '700',
  },
  // No goal / no data states
  noGoal: { fontSize: 14, lineHeight: 20, marginVertical: 8 },
  noDataArea: { alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  noDataText: { fontSize: 12, textAlign: 'center' },
  // Buttons
  btn: {
    backgroundColor: '#5B9AA8',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  btnText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  // Skeleton
  skeletonChart: {
    height: CHART_HEIGHT,
    borderRadius: 8,
    marginBottom: 12,
    opacity: 0.5,
  },
  skeletonBar: {
    height: 6,
    borderRadius: 3,
    marginBottom: 10,
    opacity: 0.5,
  },
  skeletonLabel: {
    height: 36,
    width: 70,
    borderRadius: 6,
    opacity: 0.5,
  },
});



