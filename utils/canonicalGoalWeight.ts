import type {DashboardJourney} from '../release-candidates/tdee-adaptive-review/dashboardJourney';

export function canonicalGoalWeight(journey: DashboardJourney | null | undefined) {
  // Use the earliest admitted check-in at or after the journey's first civil day.
  // The historical profile starting weight may still exist; it is not a weigh-in.
  const start = journey?.journeyStartDate
    ? journey.points.find(point => point.date >= journey.journeyStartDate!) ?? null
    : null;
  const currentKg = journey?.currentWeightKg ?? null;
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
export function goalWeightCardMetrics(journey:DashboardJourney|null|undefined) {
  const measured = canonicalGoalWeight(journey);
  const baseline = !measured.start && journey?.points.length===0 && journey.journeyStartDate && journey.startWeightKg!==null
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
