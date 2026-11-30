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
