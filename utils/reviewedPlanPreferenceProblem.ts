const codes=new Set<unknown>(['unsupported_saved_restriction','invalid_saved_food_preferences']);
/** Pass only the known server code through. Never display a server body or saved profile text. */
async function hasReviewedCode(error: unknown, accepted:Set<unknown>,statuses:readonly number[]): Promise<boolean> {
 if (!error || typeof error!=='object') return false;
 if (accepted.has((error as {message?:unknown}).message)) return true;
 const response=(error as {context?:unknown}).context;
 if(!response || typeof response!=='object') return false;
 const r=response as {status?:unknown;clone?:()=>{json:()=>Promise<unknown>}};
 if(typeof r.status!=='number'||!statuses.includes(r.status)||typeof r.clone!=='function')return false;
 try{
   const body=await r.clone().json();
   return !!body&&typeof body==='object'&&accepted.has((body as {error?:unknown}).error);
 }catch{return false;}
}
export const hasReviewedPlanPreferenceProblem=(error:unknown)=>hasReviewedCode(error,codes,[409]);
const unavailability=new Set<unknown>(['verified_plan_unavailable','preview_unavailable']);
export const hasReviewedPlanUnavailable=(error:unknown)=>hasReviewedCode(error,unavailability,[409,503]);
export const reviewedPlanPreferenceHint = (spanish:boolean) => spanish
 ? 'Hay una preferencia que no reconocemos. Revisa tu lista de alimentos excluidos en Settings.'
 : 'We didn’t recognize one preference. Check your excluded foods in Settings.';


export type ReviewedPlanningConflict='goal_changed'|'preferences_changed'|'active_goal_unavailable';
const planningConflicts=new Set<unknown>(['goal_changed','preferences_changed','active_goal_unavailable']);
/** Only an exact reviewed HTTP 409 code; no arbitrary server text or unknown conflicts. */
export async function readReviewedPlanningConflict(error:unknown):Promise<ReviewedPlanningConflict|null>{
 if(!error||typeof error!=='object')return null;
 const r=(error as {context?:{status?:unknown;clone?:()=>{json:()=>Promise<unknown>}}}).context;
 if(r?.status!==409||typeof r.clone!=='function')return null;
 try{
   const b=await r.clone().json();
   const code=b&&typeof b==='object'?(b as {error?:unknown}).error:null;
   return typeof code==='string'&&planningConflicts.has(code)?code as ReviewedPlanningConflict:null;
 }catch{return null;}
}
export const isReviewedPlanningConflict=(value:unknown):value is ReviewedPlanningConflict=>planningConflicts.has(value);
