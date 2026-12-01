import type {ObservationProgram} from './dynamicTdeeObservation';
export type BurnAction = {kind:'weight';label:string} | {kind:'diary';day:string;label:string};
export function dashboardBurnGuidance(program:ObservationProgram|null, loading:boolean, error:string|null, es:boolean, latestMeasuredDate?:string|null) {
 const text=(en:string,sp:string)=>es?sp:en;
 const needs=!loading&&!error&&program?.premium&&program.enabled?program.estimate?.dataNeeds:undefined;
 if(needs?.kind==='weigh_in'){
  const n=needs.minimumNewDates, span=needs.minimumExtraSpanDays;
  const loggedToday=!!latestMeasuredDate&&latestMeasuredDate===program?.today;
  if(loggedToday) {
   const saved=text("Today's weigh-in is saved. It can count after today closes.",'Tu pesaje de hoy está guardado. Podrá contar cuando termine el día.');
   if(!needs.distributed)return {lines:[saved,text('Check Daily Burn tomorrow. You don’t need another weigh-in today.','Consulta Daily Burn mañana. No necesitas otro pesaje hoy.')],actions:[] as BurnAction[]};
   return {lines:[
    saved,
    text(`Based on completed days, the current requirement is at least ${n} additional ${n===1?'weigh-in':'weigh-ins'}. The count updates when the day closes.`,`Con los días ya cerrados, hacen falta al menos ${n} ${n===1?'pesaje adicional':'pesajes adicionales'}. El conteo se actualiza al terminar el día.`),
    span>0?text(`Your completed history needs at least ${span} more ${span===1?'day':'days'} of coverage.`,`Tu historial de días cerrados necesita al menos ${span} ${span===1?'día más':'días más'} de cobertura.`):'',
    text('Log your next weigh-in on a different day, not again today.','Registra tu próximo pesaje en otro día, no otra vez hoy.'),
   ].filter(Boolean),actions:[] as BurnAction[]};
  }
  return {lines:[
   text(`Log at least ${n} more ${n===1?'weigh-in':'weigh-ins'} in Check-ins.`,`Registra al menos ${n} ${n===1?'pesaje adicional':'pesajes adicionales'} en Check-ins.`),
   needs.distributed?text('Use different days, with at least 2 weigh-ins per week.', 'Usa días distintos, con al menos 2 pesajes por semana.'):'',
   span>0?text(`Your weight history needs at least ${span} more ${span===1?'day':'days'} of coverage.`,`Tu historial necesita al menos ${span} ${span===1?'día más':'días más'} de cobertura.`):'',
  ].filter(Boolean),actions:[{kind:'weight',label:text('Log weight','Registrar peso')}] as BurnAction[]};
 }
 if(needs?.kind==='diary'){
  const n=needs.dates.length;
  return {lines:[
   needs.action==='complete'
    ?text(`Complete ${n} missing diary ${n===1?'day':'days'} below.`,`Completa ${n} ${n===1?'día pendiente':'días pendientes'} del diario.`)
    :text(`Review actual foods and amounts for ${n} diary ${n===1?'day':'days'} below.`,`Revisa las comidas y cantidades de ${n} ${n===1?'día':'días'} del diario.`),
   text('Add only food you actually ate.','Añade solo lo que de verdad comiste.'),
  ],actions:needs.dates.map((day):BurnAction=>({kind:'diary',day,label:text(`Open diary for ${day}`,`Abrir diario del ${day}`)}))};
 }
 return {lines:[] as string[],actions:[] as BurnAction[]};
}

/** General requirements, never account-specific counts. Useful even if the estimate
 * request failed or before an account has enough weigh-ins to check its diary. */
export function dailyBurnRequirements(es:boolean):string[] {
 return es ? [
  'En Check-ins, registra tu peso al menos 10 veces en días distintos. Deja al menos 21 días entre el primer y el último pesaje, con al menos 2 pesajes por semana y sin pasar más de 7 días entre pesajes. Para el cálculo, el último pesaje debe ser de los últimos 3 días.',
  'En el diario de Food, registra todas las comidas que realmente comiste en cada día desde el primer pesaje hasta el día anterior al último.',
 ] : [
  'In Check-ins, log at least 10 weigh-ins on different days. Allow at least 21 days between the first and last weigh-ins, with at least 2 weigh-ins per week and no gaps longer than 7 days. The latest weigh-in must be within the last 3 days.',
  'In your Food diary, log what you actually ate each day from your first weigh-in through the day before your last weigh-in.',
 ];
}
