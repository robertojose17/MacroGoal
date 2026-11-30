import {calcDailyScore} from './consistencyMath';
import {buildTargetTimeline, getTargetOnDate, type GoalRowForHistory, type TdeeRowForHistory} from '../supabase/functions/observed-snapshot-release/functions/preview-progress/accepted-goal-history';
export type DiaryMeal = {date?:string; meal_items?:readonly {calories:number|null;protein:number|null;is_scheduled:boolean|null}[]|null};
export type HistoryGoal = GoalRowForHistory & {last_adaptive_update?:string|null};

export function consumedNutrition(meals:readonly DiaryMeal[]) {
 let calories=0,protein=0;
 for(const meal of meals) for(const item of meal.meal_items??[]) {
  if(item.is_scheduled===true)continue;
  if(typeof item.calories==='number'&&Number.isFinite(item.calories))calories+=item.calories;
  if(typeof item.protein==='number'&&Number.isFinite(item.protein))protein+=item.protein;
 }
 return {calories,protein,hasMeals:calories>0||protein>0};
}

function dateInZone(value:string,zone:string){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value));
 const at=(t:string)=>parts.find(p=>p.type===t)?.value;
 return `${at('year')}-${at('month')}-${at('day')}`;
}

export function asCalendarDate(value:unknown):string|null {
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
 const parsed=new Date(value+'T00:00:00Z');
 return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value?value:null;
}

export function consistencyHistory({meals,goals,adjustments,start,end,today,timezone}:{
 meals:readonly DiaryMeal[];goals:HistoryGoal[];adjustments:TdeeRowForHistory[];start:string;end:string;today:string;timezone:string;
}) {
 const byDate=new Map<string,DiaryMeal[]>();
 for(const meal of meals){if(!meal.date)continue;const group=byDate.get(meal.date)??[];group.push(meal);byDate.set(meal.date,group);}
 // The accepted goal history supplies date boundaries and acceptance order. A legacy
 // in-place adaptation has no verified historical protein snapshot; don't backfill it.
 const ordered=[...goals].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
 const trusted=ordered.map((goal,i)=>{
  const from=Date.parse(goal.created_at),next=i+1<ordered.length?Date.parse(ordered[i+1].created_at):Infinity;
  const olderAppliedEstimate=adjustments.some(e=>e.adjustment_applied&&Date.parse(e.created_at)>=from&&Date.parse(e.created_at)<next);
  const adaptiveDay=asCalendarDate(goal.last_adaptive_update);
  const snapshotAtAcceptance=adaptiveDay
    ? Number.isFinite(from)&&dateInZone(goal.created_at,timezone)===adaptiveDay
    : Boolean(goal.last_adaptive_update)&&Date.parse(goal.last_adaptive_update!)===from;
  // Current TDEE acceptance inserts a goal snapshot (new created_at + last_adaptive_update).
  // Its base figure is an intake-rate anchor, not the calories actually prescribed.
  if(snapshotAtAcceptance&&!olderAppliedEstimate)return {...goal,base_daily_calories:goal.daily_calories};
  const legacy=olderAppliedEstimate||Boolean(goal.last_adaptive_update)||
    (goal.base_daily_calories!=null&&goal.base_daily_calories!==goal.daily_calories);
  return legacy?{...goal,protein_g:null}:goal;
 });
 let timeline:ReturnType<typeof buildTargetTimeline>=[];
 try { timeline=buildTargetTimeline(trusted,adjustments,timezone); } catch { /* Ambiguous history is not a target. */ }
 const active=goals.filter(g=>g.is_active);
 const todayGoal=active.length===1 && dateInZone(active[0].created_at,timezone)<=today ? active[0]:null;
 const valid=(v:number|null):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
 let points=0,totalDays=0,scoredDays=0,trackedDays=0,trackedWithTargets=0,sumCal=0,sumProt=0,calorieOnTargetDays=0,proteinOnTargetDays=0;
 for(let n=Date.parse(start+'T00:00:00Z');n<=Date.parse(end+'T00:00:00Z');n+=86400000){
  const date=new Date(n).toISOString().slice(0,10), d=consumedNutrition(byDate.get(date)??[]);
  totalDays++;
  if(d.hasMeals)trackedDays++;
  if(!d.hasMeals){scoredDays++;continue;} // Missing logs are always 0, regardless of target.
  const historical=getTargetOnDate(timeline,date);
  const cal=date===today&&todayGoal?todayGoal.daily_calories:historical.calorieTarget;
  const prot=date===today&&todayGoal?todayGoal.protein_g:historical.proteinTarget;
  if(!valid(cal)||!valid(prot))continue;
  scoredDays++;trackedWithTargets++;
  const calPct=d.calories/cal*100, protPct=d.protein/prot*100;
  sumCal+=calPct;sumProt+=protPct;
  if(calPct>=95&&calPct<=105)calorieOnTargetDays++;
  if(protPct>=95&&protPct<=105)proteinOnTargetDays++;
  points+=calcDailyScore(true,d.calories,cal,d.protein,prot);
 }
 return {score:scoredDays ? Math.round(points/scoredDays):null,totalDays,scoredDays,trackedDays,trackedWithTargets,
  avgCalorieAccuracy:trackedWithTargets?Math.round(sumCal/trackedWithTargets):0,
  avgProteinAccuracy:trackedWithTargets?Math.round(sumProt/trackedWithTargets):0,
  calorieOnTargetDays,proteinOnTargetDays,
  trackedToday:consumedNutrition(byDate.get(today)??[]).hasMeals};
}
