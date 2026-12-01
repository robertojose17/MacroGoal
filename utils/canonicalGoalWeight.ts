import type {DashboardJourney} from '../release-candidates/tdee-adaptive-review/dashboardJourney';

export type RestartBaselineProfile={id:string;journey_restart_count:number|null;journey_start_date:string|null;journey_start_weight:number|null};
export function verifiedRestartBaseline(journey:DashboardJourney|null|undefined,owner:string|null,profile:RestartBaselineProfile|null|undefined){
 return !!owner&&profile?.id===owner&&(profile.journey_restart_count??0)>0&&!!journey&&
  profile.journey_start_date===journey.journeyStartDate&&profile.journey_start_weight===journey.startWeightKg;
}

export function canonicalGoalWeight(journey: DashboardJourney | null | undefined, options?:{useRestartBaseline?:boolean}) {
  const saved=options?.useRestartBaseline&&journey?.journeyStartDate&&journey.startWeightKg!==null
    ? {date:journey.journeyStartDate,kg:journey.startWeightKg} : null;
  // Use the earliest admitted check-in at or after the journey's first civil day.
  // The historical profile starting weight may still exist; it is not a weigh-in.
  const first=journey?.journeyStartDate
    ? journey.points.find(point => point.date >= journey.journeyStartDate!) ?? null : null;
  const start=saved??first;
  const currentKg = saved ? journey?.points.at(-1)?.kg??null : journey?.currentWeightKg ?? null;
  const goalKg = journey?.goalWeightKg ?? null;
  const range = start && goalKg !== null ? goalKg-start.kg : null;
  const fraction = range !== null && range !== 0 && start && currentKg !== null
    ? Math.max(0,Math.min(1,(currentKg-start.kg)/range)) : null;
  const reached = currentKg !== null && goalKg !== null && (currentKg===goalKg || fraction===1);
  return {
    start,currentKg,goalKg,fraction,reached,
    percent:fraction===null ? null : Math.round(fraction*100),
    remainingKg:currentKg!==null && goalKg!==null ? Math.abs(goalKg-currentKg) : null,
    weightLostKg:start && currentKg!==null && range!==null && range<0 ? Math.max(0,start.kg-currentKg) : null,
  };
}

/** Dashboard presentation only. A saved setup baseline is never a weigh-in. */
export function goalWeightCardMetrics(journey:DashboardJourney|null|undefined, useRestartBaseline=false) {
  const measured = canonicalGoalWeight(journey,{useRestartBaseline});
  if(useRestartBaseline&&journey?.journeyStartDate&&journey.startWeightKg!==null&&journey.points.length>0)
    return {...measured,baseline:{date:journey.journeyStartDate,kg:journey.startWeightKg}};
  const baseline = journey?.points.length===0 && journey.journeyStartDate && journey.startWeightKg!==null
    ? {date:journey.journeyStartDate,kg:journey.startWeightKg} : null;
  if (!baseline) {
    if(journey?.journeyStartDate&&journey.points.length===0)
      return {...measured,baseline,currentKg:null,reached:false,fraction:null,percent:null,remainingKg:null};
    return {...measured,baseline};
  }
  return {...measured,start:baseline,baseline,currentKg:null,reached:false,
    fraction:measured.goalKg===null ? null : 0,percent:measured.goalKg===null ? null : 0,
    remainingKg:measured.goalKg===null ? null : Math.abs(measured.goalKg-baseline.kg)};
}
