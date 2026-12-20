const codes=new Set<unknown>(['unsupported_saved_restriction','invalid_saved_food_preferences']);
/** Pass only the known server code through. Never display a server body or saved profile text. */
export async function hasReviewedPlanPreferenceProblem(error: unknown): Promise<boolean> {
 if (!error || typeof error!=='object') return false;
 if (codes.has((error as {message?:unknown}).message)) return true;
 const response=(error as {context?:unknown}).context;
 if(!response || typeof response!=='object') return false;
 const r=response as {status?:unknown;clone?:()=>{json:()=>Promise<unknown>}};
 if(r.status!==409||typeof r.clone!=='function')return false;
 try{
   const body=await r.clone().json();
   return !!body&&typeof body==='object'&&codes.has((body as {error?:unknown}).error);
 }catch{return false;}
}
export const reviewedPlanPreferenceHint = (spanish:boolean) => spanish
 ? 'Hay una preferencia que no reconocemos. Revisa tu lista de alimentos excluidos en Settings.'
 : 'We didn’t recognize one preference. Check your excluded foods in Settings.';
