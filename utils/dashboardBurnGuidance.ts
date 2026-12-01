import type {ObservationProgram} from './dynamicTdeeObservation';
import type {DailyBurnLoggedProgress} from './dailyBurnLoggedProgress';

const MIN_WEIGH_INS=10, MIN_SPAN_DAYS=21;
export function dashboardBurnGuidance(
 program:ObservationProgram|null, loading:boolean, error:string|null, es:boolean, latestMeasuredDate?:string|null, logged?:DailyBurnLoggedProgress|null,
):string {
 const t=(en:string,sp:string)=>es?sp:en;
 if(loading&&!logged)return '';
 const bullets=(lines:string[])=>lines.map(line=>'• '+line).join('\n\n');
 if(!logged&&!error&&program&&!program.premium)return t('Daily Burn is a Premium feature.','Daily Burn es una función Premium.');
 if(!logged&&!error&&program&&!program.enabled)return '';
 const estimate=!error?program?.estimate:null, stats=estimate?.trackingProgress??logged, needs=estimate?.dataNeeds;
 // Only give general steps if records were not verified. Never present a
 // transport error or treat a failed read as zero records.
 if(!stats&&!needs) {
  if(estimate&&['unsupported_age','invalid_data','unknown_calorie_provenance'].includes(estimate.reason))return '';
  return bullets([
   t('Log weight on 10 different days, with at least 21 days between the first and last weigh-ins.','Registra tu peso en 10 días distintos, con al menos 21 días entre el primero y el último.'),
   t('Log what you ate each day in Food.','Registra en Food lo que comiste cada día.'),
  ]);
 }
 const done:string[]=[], missing:string[]=[];
 const diary=estimate?.trackingProgress?.diary??logged?.diary;
 const todaySaved=logged?.todaySaved===true||!!program&&latestMeasuredDate===program.today;
 if(stats){
  const recorded=stats.weightDays+(todaySaved?1:0);
  done.push(t(`Weigh-ins: ${recorded} recorded days (minimum ${MIN_WEIGH_INS}).`,`Pesajes: ${recorded} días registrados (mínimo ${MIN_WEIGH_INS}).`));
  if(stats.spanDays!==null)done.push(stats.spanDays<=MIN_SPAN_DAYS
   ?t(`Weight history: ${stats.spanDays} of ${MIN_SPAN_DAYS} days needed.`,`Historial de peso: ${stats.spanDays} de ${MIN_SPAN_DAYS} días requeridos.`)
   :t(`Weight history: ${stats.spanDays} days (minimum ${MIN_SPAN_DAYS}).`,`Historial de peso: ${stats.spanDays} días (mínimo ${MIN_SPAN_DAYS}).`));
  if(diary)done.push(t(`Food: ${diary.loggedDays} of ${diary.days} days logged between your weigh-ins.`,`Comida: ${diary.loggedDays} de ${diary.days} días registrados entre pesajes.`));
  else if(logged)done.push(t(`Food: ${logged.foodDays} recent days logged.`,`Comida: ${logged.foodDays} días recientes registrados.`));
 }
 if(todaySaved)done.push(t('Today’s weigh-in is saved. It counts after today ends.','Tu pesaje de hoy ya está guardado. Cuenta cuando termine el día.'));
 if(needs?.kind==='weigh_in'){
  if(estimate?.reason==='stale_weight'){
   if(!todaySaved)missing.push(t('Log 1 recent weigh-in.','Registra 1 pesaje reciente.'));
  }else{
   const n=needs.minimumNewDates, span=needs.minimumExtraSpanDays;
   missing.push(todaySaved
    ?t(`Completed days still need at least ${n} more weigh-in days. No second weigh-in today.`,`En días cerrados faltan al menos ${n} días con pesaje. No te peses otra vez hoy.`)
    :t(`Log at least ${n} more ${n===1?'weigh-in on a different day':'weigh-ins on different days'}.`,`Registra al menos ${n} ${n===1?'pesaje más en otro día':'pesajes más en días distintos'}.`));
   if(span>0)missing.push(t(`Build ${span} more ${span===1?'day':'days'} of weight history.`,`Acumula ${span} ${span===1?'día más':'días más'} de historial de peso.`));
   if(needs.distributed&&(!logged||(!logged.deficientWeeks&&logged.longestGap<=7)))missing.push(t('Keep at least 2 weigh-ins per week and no gaps longer than 7 days.','Mantén al menos 2 pesajes por semana y no dejes más de 7 días entre ellos.'));
  }
 }
 if(!needs&&logged&&estimate?.status!=='estimated'){
  const afterToday=logged.weightDays+(logged.todaySaved?1:0);
  const n=Math.max(0,MIN_WEIGH_INS-afterToday);
  const span=Math.max(0,MIN_SPAN_DAYS-logged.spanDays);
  if(n)missing.push(t(`Log ${n} more ${n===1?'weigh-in on a different day':'weigh-ins on different days'}.`,`Registra ${n} ${n===1?'pesaje más en otro día':'pesajes más en días distintos'}.`));
  if(span)missing.push(t(`Build ${span} more ${span===1?'day':'days'} of weight history.`,`Acumula ${span} ${span===1?'día más':'días más'} de historial de peso.`));
  if(logged.weightDays>0&&!logged.recent&&!todaySaved&&!n)missing.push(t('Log 1 recent weigh-in.','Registra 1 pesaje reciente.'));

 }
 if(logged?.deficientWeeks)missing.push(t(`${logged.deficientWeeks} of your recent weeks had fewer than 2 weigh-ins. Log 2 per week going forward.`,`${logged.deficientWeeks} de tus semanas recientes tuvieron menos de 2 pesajes. De ahora en adelante, registra 2 por semana.`));
 if(logged&&logged.longestGap>7)missing.push(t(`Your longest gap was ${logged.longestGap} days. Keep future weigh-ins no more than 7 days apart.`,`Tu intervalo más largo fue de ${logged.longestGap} días. No dejes más de 7 días entre próximos pesajes.`));
 const formatDates=(dates:string[])=>dates.map(day=>new Intl.DateTimeFormat(es?'es':'en',{month:'short',day:'numeric',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'))).join(', ');
 if(needs?.kind==='diary') {
  const n=needs.dates.length;
  const dates=formatDates(needs.dates);
  missing.push(needs.action==='complete'
   ?t(`Log what you ate on ${n} missing ${n===1?'day':'days'}: ${dates}.`,`Registra lo que comiste en ${n} ${n===1?'día sin registro':'días sin registro'}: ${dates}.`)
   :t(`Review the food and amounts logged on ${n} ${n===1?'day':'days'}: ${dates}. Only fix what’s missing or incorrect.`,`Revisa las comidas y cantidades de ${n} ${n===1?'día':'días'}: ${dates}. Corrige solo lo que falte o esté mal.`));
 } else if(diary&&diary.loggedDays<diary.days) {
  const n=diary.days-diary.loggedDays;
  const dates=logged?.diaryMissing.length===n?': '+formatDates(logged.diaryMissing):'';
  missing.push(t(`Log what you ate on ${n} missing diary ${n===1?'day':'days'}${dates}.`,`Registra lo que comiste en ${n} ${n===1?'día pendiente':'días pendientes'} del diario${dates}.`));
 } else if(logged&&!diary)missing.push(t('Log what you ate each day in Food.','Registra en Food lo que comiste cada día.'));

 if(estimate?.reason==='unstable_weight'||estimate?.reason==='implausible_estimate'){
  missing.push(t('Keep logging your actual food and weigh-ins. No past records need to be changed.','Sigue registrando tus comidas y pesajes reales. No cambies registros anteriores.'));
 }
 return [
  done.length?`${t('What you’ve logged','Lo que llevas')}\n${bullets(done)}`:'',
  missing.length?`${t('What’s left','Lo que te falta')}\n${bullets(missing)}`:'',
 ].filter(Boolean).join('\n\n');
}
