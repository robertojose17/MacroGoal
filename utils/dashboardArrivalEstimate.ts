import {deriveDashboardJourney,parseDashboardJourney,type DashboardJourney} from '../release-candidates/tdee-adaptive-review/dashboardJourney';
import {canonicalGoalWeight} from './canonicalGoalWeight';
import {KG_PER_LB} from './weightUnits';
const DAY=86400000;
export type DashboardArrivalEstimate={status:'estimated';date:string;daysFromLatest:number}|{status:'reached'}|{status:'unavailable';reason:'invalid'|'insufficient'|'direction'|'past'|'horizon'};
const calendar=(value:string)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return NaN;const n=Date.parse(value+'T00:00:00Z');return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===value?n:NaN;};
export function localCalendarDate(now:Date):string{return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;}
/** Conditional display-only extrapolation. Does not populate server projection or alter targets. */
export function dashboardArrivalEstimate(input:DashboardJourney|null|undefined,today:string,useRestartBaseline=false):DashboardArrivalEstimate{
 const hold=(reason:'invalid'|'insufficient'|'direction'|'past'|'horizon'):DashboardArrivalEstimate=>({status:'unavailable',reason});
 const d=parseDashboardJourney(input),now=calendar(today);if(!d||!Number.isFinite(now))return hold('invalid');
 const last=d.points.at(-1);if(!last||d.currentWeightKg===null||d.goalWeightKg===null||d.currentWeightDate!==last.date||d.currentWeightKg!==last.kg||d.points.some(p=>calendar(p.date)>now))return hold('invalid');
 if(now-calendar(last.date)>7*DAY)return hold('insufficient');
 if(canonicalGoalWeight(d,{useRestartBaseline}).reached)return {status:'reached'};
 // Recompute the existing robust observation gates at today's calendar date; never trust a stale cached rate.
 const checked=deriveDashboardJourney({journeyStartDate:d.journeyStartDate,today,goalWeightKg:d.goalWeightKg,checkIns:d.points.map(p=>({date:p.date,weight:p.kg}))});
 const rate=checked.trend.kgPerWeek;if(checked.trend.status!=='estimated'||rate===null||!Number.isFinite(rate))return hold('insufficient');
 const delta=d.goalWeightKg-d.currentWeightKg;if(rate===0||delta*rate<=0)return hold('direction');
 // Ignore sub-millisecond floating-point noise at whole-day boundaries, not actual fractional days.
 const days=Math.max(1,Math.ceil(delta/rate*7-1e-9));if(!Number.isSafeInteger(days)||days<1||days>365)return hold('horizon');
 const arrival=calendar(last.date)+days*DAY;if(arrival<now)return hold('past');
 if(arrival-now>365*DAY)return hold('horizon');
 return {status:'estimated',date:new Date(arrival).toISOString().slice(0,10),daysFromLatest:days};
}

export type SavedGoalPace = Readonly<{
  user_id?: unknown; is_active?: unknown; goal_type?: unknown; loss_rate_lbs_per_week?: unknown;
  target_weight?: unknown; start_journey_date?: unknown;
}>;

/** A plan date is a setup illustration, never a date inferred from fabricated measurements. */
export function dashboardGoalArrival(journey:DashboardJourney|null|undefined,today:string,ownerId:string,plan?:SavedGoalPace|null,useRestartBaseline=false):DashboardArrivalEstimate|{status:'planned';date:string} {
  const observed=dashboardArrivalEstimate(journey,today,useRestartBaseline);
  if(observed.status!=='unavailable'||observed.reason==='direction'||observed.reason==='past'||observed.reason==='horizon')return observed;
  const d=parseDashboardJourney(journey),now=calendar(today);
  if(!d||!Number.isFinite(now)||!ownerId||plan?.user_id!==ownerId||plan.is_active!==true||
    !d.journeyStartDate||d.journeyStartDate!==plan.start_journey_date||d.journeyStartDate>today||
    d.startWeightKg===null||d.goalWeightKg===null||typeof plan.target_weight!=='number'||!Number.isFinite(plan.target_weight)||
    Math.abs(plan.target_weight-d.goalWeightKg)>1e-6||plan.goal_type!=='lose'||
    typeof plan.loss_rate_lbs_per_week!=='number'||!Number.isFinite(plan.loss_rate_lbs_per_week)||
    plan.loss_rate_lbs_per_week<=0||plan.loss_rate_lbs_per_week>2||d.startWeightKg<=d.goalWeightKg||
    d.points.some(p=>p.date<d.journeyStartDate!||p.date>today)||d.trend.status==='estimated'||
    (d.points.length>0&&(d.currentWeightDate!==d.points.at(-1)!.date||d.currentWeightKg!==d.points.at(-1)!.kg)))return observed;
  const days=Math.ceil((d.startWeightKg-d.goalWeightKg)*7/(plan.loss_rate_lbs_per_week*KG_PER_LB)-1e-9);
  if(!Number.isSafeInteger(days)||days<1||days>365)return observed;
  const arrival=calendar(d.journeyStartDate)+days*DAY;
  if(arrival<now||arrival-now>365*DAY)return observed;
  return {status:'planned',date:new Date(arrival).toISOString().slice(0,10)};
}
