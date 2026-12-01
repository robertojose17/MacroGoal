import type {DashboardJourney} from '../release-candidates/tdee-adaptive-review/dashboardJourney';

const validWeight=(kg:unknown):kg is number=>typeof kg==='number'&&Number.isFinite(kg)&&kg>0&&kg<=1000;
const civilDate=(date:string|null):date is string=>{
 const time=date?Date.parse(date+'T00:00:00Z'):NaN;
 return date!==null&&Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===date;
};
export type SavedJourneyProfile={id:string;journey_start_date:string|null;journey_start_weight:number|null;goal_weight?:number|null};

export function savedJourneySetup(owner:string|null, profile:SavedJourneyProfile|null|undefined, today:string) {
 if(!owner||profile?.id!==owner)return {baseline:null,goalKg:null};
 const date=profile.journey_start_date,kg=profile.journey_start_weight;
 return {
  baseline:civilDate(date)&&date<=today&&validWeight(kg)?{date,kg}:null,
  goalKg:validWeight(profile.goal_weight)?profile.goal_weight:null,
 };
}

/**
 * The signed-in profile owns the setup baseline. Match the observation's
 * journey boundary before combining independent reads (e.g. during restart).
 * The weight may have been edited since the observation was fetched.
 */
export function bindSavedJourneyProfile(
 journey:DashboardJourney|null|undefined,owner:string|null,profile:SavedJourneyProfile|null|undefined,
):DashboardJourney|null {
 if(!owner||profile?.id!==owner||!journey||profile.journey_start_date!==journey.journeyStartDate)return null;
 const kg=profile.journey_start_weight;
 return {...journey,startWeightKg:journey.journeyStartDate&&validWeight(kg)?kg:null};
}

export function canonicalGoalWeight(journey: DashboardJourney | null | undefined) {
  const start=journey?.journeyStartDate&&journey.startWeightKg!==null
    ? {date:journey.journeyStartDate,kg:journey.startWeightKg} : null;
  // Do not count a check-in from a previous journey, or treat a saved baseline
  // as an observed check-in. A same-day check-in only updates the current value.
  const latest=journey?.points.at(-1);
  const currentKg=latest&&(!journey?.journeyStartDate||latest.date>=journey.journeyStartDate)?latest.kg:null;
  const goalKg=journey?.goalWeightKg??null;
  const range=start&&goalKg!==null?goalKg-start.kg:null;
  const fraction=range!==null&&range!==0&&start&&currentKg!==null
    ? Math.max(0,Math.min(1,(currentKg-start.kg)/range)):null;
  const reached=currentKg!==null&&goalKg!==null&&(currentKg===goalKg||fraction===1);
  return {
    start,currentKg,goalKg,fraction,reached,
    percent:fraction===null?null:Math.round(fraction*100),
    remainingKg:currentKg!==null&&goalKg!==null?Math.abs(goalKg-currentKg):null,
    weightLostKg:start&&currentKg!==null&&range!==null&&range<0?Math.max(0,start.kg-currentKg):null,
  };
}

/** A day-one setup baseline is never written to or counted as a weigh-in. */
export function goalWeightCardMetrics(journey:DashboardJourney|null|undefined) {
  const measured=canonicalGoalWeight(journey);
  const baseline=measured.start;
  if(!baseline||measured.currentKg!==null)return {...measured,baseline};
  return {...measured,baseline,fraction:measured.goalKg===null?null:0,percent:measured.goalKg===null?null:0,
    remainingKg:measured.goalKg===null?null:Math.abs(measured.goalKg-baseline.kg)};
}
