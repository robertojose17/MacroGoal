import { deriveDashboardJourney } from '../../../../../release-candidates/tdee-adaptive-review/dashboardJourney.ts';
import { progressHeaders } from './dispatcher.ts';
import { buildTargetTimeline, hasTargetIntegrityConflict } from '../preview-progress/historicalTargets.ts';
import { resolveWeightSource } from '../preview-progress/weightSource.ts';
import { computeTrendWeight } from '../preview-progress/trendWeight.ts';
import { computeWeightPace } from '../preview-progress/weightPace.ts';
import { aggregateNutritionByDay, computeLoggingReliability } from '../preview-progress/loggingReliability.ts';
import { computeAdherence } from '../preview-progress/adherence.ts';
import { assembleProgressState } from '../preview-progress/assemble.ts';
import { todayInZone } from '../dynamic-tdee/data.ts';
type Dependencies = { authenticate:(token:string)=>Promise<string|null>; context:(authorization:string)=>Promise<any>;
  read:(owner:string,authorization:string,now:Date)=>Promise<any>; now?:()=>Date };
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:progressHeaders});
function access(context:any,owner:string) {
  if (!context || context.ownerId!==owner || context.safety?.enabled!==false || context.safety?.eligibility!=='unverified' || context.proposal!==null)
    throw new Error('observation_unavailable');
}
/** Directional journey progress, not an assessment of pace or a recommendation.
 * No directional denominator exists for maintenance (start === goal).
 */
export function observedJourneyProgress(start: unknown, goal: unknown, current: unknown): number | null {
  if (typeof start !== 'number' || typeof goal !== 'number' || typeof current !== 'number' ||
      !Number.isFinite(start) || !Number.isFinite(goal) || !Number.isFinite(current) ||
      start <= 0 || goal <= 0 || current <= 0 || start === goal) return null;
  return Math.max(0, Math.min(1, (current - start) / (goal - start)));
}
/** Fourteen completed local calendar dates: [today - 14 days, today).
 * Today is excluded because its diary may still be incomplete.
 */
export function completedFourteenDays<T extends {date: string}>(rows: T[], today: string): T[] {
  const start = new Date(Date.parse(today + 'T12:00:00Z') - 14 * 86400000).toISOString().slice(0,10);
  return rows.filter(row => row.date >= start && row.date < today);
}
export function createObservedProgressHandler(deps:Dependencies) {
  return async (req:Request):Promise<Response> => {
    if(req.method!=='POST') return reply(405,{error:'method_not_allowed'});
    const authorization=req.headers.get('authorization')??'',token=authorization.match(/^Bearer\s+(\S+)$/i)?.[1];
    if(!token)return reply(401,{error:'authentication_required'});
    try {
      const owner=await deps.authenticate(token);if(!owner)return reply(401,{error:'authentication_required'});
      const text=await req.text();if(text.length>2048)return reply(400,{error:'invalid_request'});
      let body:any;try{body=JSON.parse(text);}catch{return reply(400,{error:'invalid_request'});}
      if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>k!=='userId'))return reply(400,{error:'invalid_request'});
      if(body.userId!==undefined&&body.userId!==owner)return reply(403,{error:'owner_mismatch'});
      // This POST is observation-only. Retry one fresh complete read on explicit context invalidation, never reuse a partial snapshot.
      let data:any;
      for(let attempt=0;attempt<2;attempt++) {
        try {
          const before=await deps.context(authorization);access(before,owner);
          const now=deps.now?.()??new Date(),candidate=await deps.read(owner,authorization,now);
          const after=await deps.context(authorization);access(after,owner);
          if(before.fingerprint!==after.fingerprint||before.today!==after.today||candidate.todayStr!==before.today||
            todayInZone(now,candidate.profile.timezone)!==before.today||candidate.profile.journey_start_date!==after.profile?.journey_start_date)
            throw new Error('context_changed');
          data=candidate;
          break;
        }catch(error){
          if(req.signal.aborted || attempt!==0 || !(error instanceof Error) || error.message!=='context_changed')throw error;
        }
      }
      const {profile,activeGoal,allGoals,checkInWeights,nutritionRaw,tdeeEstimates,todayStr}=data;
      const timeline=buildTargetTimeline(allGoals,tdeeEstimates,profile.timezone);
      const weightSource=resolveWeightSource(checkInWeights);
      const nutrition=aggregateNutritionByDay(nutritionRaw),loggingResult=computeLoggingReliability(nutrition,todayStr);
      const weightPace=computeWeightPace(weightSource.points,todayStr);
      const last14=completedFourteenDays(nutrition,todayStr);
      const phaseHistory=tdeeEstimates.filter((t:any)=>todayInZone(new Date(t.created_at),profile.timezone)>=profile.journey_start_date);
      const state=assembleProgressState({userId:owner,profile,activeGoal,weightSource,trendWeightLbs:computeTrendWeight(weightSource.points),weightPace,
        loggingResult,adherence:computeAdherence(nutrition,timeline,loggingResult.loggingReliability,todayStr),
        tdee:{value:null,source:'none',confidence:null},statusResult:{progressStatus:'INSUFFICIENT_DATA',possiblePlateau:false},
        projection:{projectedGoalDate:null,projectedGoalDateRange:null,projectionBasis:'none',projectionConfidence:null,weeksToGoal:null},
        tdeeEstimates:phaseHistory,targetTimeline:timeline,hasTargetIntegrityConflict:hasTargetIntegrityConflict(activeGoal?.daily_calories??null,tdeeEstimates,activeGoal?.created_at),todayStr,
        avgDailyCaloriesLogged:last14.length>=4?Math.round(last14.reduce((s,d)=>s+d.calories,0)/last14.length):null,
        avgDailyProteinLogged:last14.length>=4?Math.round(last14.reduce((s,d)=>s+d.protein,0)/last14.length*10)/10:null});
      // Observations and accepted targets only. No legacy TDEE/formula, pace target,
      // deadline projection, recommendation or mutation is activated by this route.
      const adaptiveHistory=state.adaptiveHistory.map(h=>({...h,effectiveDate:timeline.find(e=>e.sourceWeekStart===h.weekStart&&e.calorieTarget===h.prescribedCalories)?.effectiveDate??h.effectiveDate}));
      const dashboardJourney = deriveDashboardJourney({journeyStartDate:profile.journey_start_date,startingWeightKg:profile.journey_start_weight??null,today:todayStr,goalWeightKg:profile.goal_weight,checkIns:data.journeyCheckIns??checkInWeights});
      const toLbs=(kg:number|null)=>kg===null?null:kg*2.20462262185;
      const start=toLbs(dashboardJourney.startWeightKg),current=toLbs(dashboardJourney.currentWeightKg),goal=toLbs(dashboardJourney.goalWeightKg);
      const progressFraction = observedJourneyProgress(start, goal, current);
      const journeyProgress = {
        startWeightLbs: start,
        goalWeightLbs: goal,
        currentWeightLbs: current,
        progressFraction,
      };
      return reply(200,{...state,dashboardJourney,journeyStartWeightLbs:start,currentWeightLbs:current,goalWeightLbs:goal,lastWeighInDate:dashboardJourney.currentWeightDate,daysSinceLastWeighIn:dashboardJourney.currentWeightDate?Math.floor((Date.parse(todayStr+'T00:00:00Z')-Date.parse(dashboardJourney.currentWeightDate+'T00:00:00Z'))/86400000):null,totalWeightChangeLbs:current!==null&&start!==null?current-start:null,progressToGoalFraction:progressFraction,journeyProgress,adaptiveHistory,lastAdaptiveAdjustment:adaptiveHistory[0]??null,observationOnly:true,
        observationVersion:'observed-progress-v1',interpretationAvailable:false,proposal:null,safety:{enabled:false,eligibility:'unverified'}});
    } catch(error) {
      const message=error instanceof Error?error.message:'';
      if(message.includes('observation_unavailable'))return reply(403,{error:'observation_unavailable'});
      if(message==='context_changed')return reply(409,{error:message});
      return reply(503,{error:'source_unavailable'});
    }
  };
}
