import type {TdeeDashboardAttention} from './tdeeDashboardAttention';
type BoundProfile={id:string;journey_start_date:string|null;journey_restart_count:number|null};
type BoundGoal={id:string;user_id:string;is_active:boolean|null;start_journey_date:string|null;daily_calories:number;protein_g:number;carbs_g:number;fats_g:number;fiber_g:number};
/** This is an explicit manual acceptance of the same targets, never an adaptive proposal. */
export function journeyTdeeReconfirmation(profile:BoundProfile|null|undefined,goal:BoundGoal|null|undefined,attention:TdeeDashboardAttention|null,now=Date.now()){
 const captured=attention?Date.parse(attention.capturedAt):NaN;
 if(!profile||!goal||!attention||!Number.isFinite(now)||!Number.isFinite(captured)||!profile.journey_start_date||!Number.isInteger(profile.journey_restart_count)||
   (profile.journey_restart_count??0)<1||goal.user_id!==profile.id||!goal.is_active||goal.start_journey_date!==profile.journey_start_date||
   attention.ownerId!==profile.id||!attention.premium||attention.status!=='none'||attention.reason!=='baseline_required'||
   attention.actionable!==false||attention.proposal!==null||!Number.isFinite(attention.expiresAt)||attention.expiresAt<=now||captured>now)return null;
 const {daily_calories,protein_g,carbs_g,fats_g,fiber_g}=goal;
 if(![daily_calories,protein_g,carbs_g,fats_g,fiber_g].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=10000)||
   daily_calories<=0||Math.abs(daily_calories-4*protein_g-4*carbs_g-9*fats_g)>10)return null;
 return {daily_calories,protein_g,carbs_g,fats_g,fiber_g};
}
