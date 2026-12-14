/** Local-date Planning helpers; no recurrence and never expand a Full Plan onto the wrong day. */
export type PlanningSelection = Readonly<{ date: string; planId: string }>;
export type PlanningAction = 'assign' | 'remove' | 'schedule';
export type PlanningReceipt = {status:'assigned'|'removed'|'scheduled'|'unchanged';inserted:number;updated:number;removed:number};
type PlanningError = {message?:string;details?:string;code?:string};
export type PlanningRpc = (name:'planning_apply_day_v1'|'planning_assign_and_schedule_v1'|'planning_delete_plan_v1',
  params:Record<string,string|null>)=>PromiseLike<{data:unknown;error:PlanningError|null}>;

export function planningLocalDate(date:Date):string {
  return String(date.getFullYear()).padStart(4,'0')+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
}
export function isPlanningDate(value:unknown):value is string {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const [year,month,day]=value.split('-').map(Number);
  if(year<1900||year>2200)return false;
  const check=new Date(Date.UTC(year,month-1,day,12));
  return check.getUTCFullYear()===year&&check.getUTCMonth()+1===month&&check.getUTCDate()===day;
}
export function planningDateDisplay(value:string):Date {
  if(!isPlanningDate(value))throw new Error('planning_bad_request');
  const [year,month,day]=value.split('-').map(Number);
  return new Date(year,month-1,day,12);
}
export function planningWeekDates(offset=0,anchor=new Date()):readonly string[] {
  const start=new Date(anchor.getFullYear(),anchor.getMonth(),anchor.getDate(),12);
  start.setDate(start.getDate()-((start.getDay()+6)%7)+offset*7);
  return Array.from({length:7},(_,i)=>new Date(start.getFullYear(),start.getMonth(),start.getDate()+i,12)).map(planningLocalDate);
}
export function selectPlanningDayItems<T extends {date:string}>(rows:readonly T[],targetDate:string):T[] {
  if(!isPlanningDate(targetDate)||rows.some(row=>!isPlanningDate(row.date)))return [];
  const dates=new Set(rows.map(row=>row.date));
  return dates.size===1?[...rows]:rows.filter(row=>row.date===targetDate);
}
export function selectedPlanningDates(dates:readonly string[],assignment:Readonly<Record<string,string>>):PlanningSelection[] {
  return dates.flatMap(date=>isPlanningDate(date)&&assignment[date]?[{date,planId:assignment[date]}]:[]);
}

const statusByAction:Record<PlanningAction,readonly string[]>={assign:['assigned'],remove:['removed'],schedule:['scheduled','unchanged']};
export async function commitPlanningDay(owner:string,date:string,planId:string|null,expectedPlanId:string|null,
  action:PlanningAction,rpc:PlanningRpc):Promise<PlanningReceipt>{
  if(!owner||!isPlanningDate(date)||!statusByAction[action]||((action==='remove')!==(planId===null)))throw new Error('planning_bad_request');
  const {data,error}=await rpc('planning_apply_day_v1',{
    p_owner:owner,p_date:date,p_plan_id:planId,p_expected_plan_id:expectedPlanId,p_action:action,
  });
  if(error)throw error;
  return requirePlanningReceipt(data,statusByAction[action]);
}

function requirePlanningReceipt(data:unknown, statuses:readonly string[]):PlanningReceipt {
  const row=data as Partial<PlanningReceipt>|null;
  if(!row || !statuses.includes(row.status||'') ||
    ![row.inserted,row.updated,row.removed].every(v=>typeof v==='number'&&Number.isInteger(v)&&v>=0)) {
    throw new Error('planning_unconfirmed');
  }
  return row as PlanningReceipt;
}
export async function assignAndSchedulePlanningDay(owner:string,date:string,planId:string,expectedPlanId:string|null,
  rpc:PlanningRpc):Promise<PlanningReceipt>{
  if(!owner||!isPlanningDate(date)||!planId)throw Error('planning_bad_request');
  const {data,error}=await rpc('planning_assign_and_schedule_v1',{
    p_owner:owner,p_date:date,p_plan_id:planId,p_expected_plan_id:expectedPlanId,
  });
  if(error)throw error;
  return requirePlanningReceipt(data,statusByAction.schedule);
}

export async function deletePlanningPlan(owner:string,planId:string,rpc:PlanningRpc):Promise<void>{
  if(!owner||!planId)throw new Error('planning_bad_request');
  const {error}=await rpc('planning_delete_plan_v1',{p_owner:owner,p_plan_id:planId});
  if(error)throw error;
}

export type PlanningScheduleResult={
  completed:ReadonlyArray<{selection:PlanningSelection;receipt:PlanningReceipt}>;
  failed:ReadonlyArray<{selection:PlanningSelection;error:unknown}>;
};
export async function schedulePlanningDates(owner:string,confirmed:readonly PlanningSelection[],rpc:PlanningRpc):Promise<PlanningScheduleResult>{
  const frozen=confirmed.map(selection=>({...selection}));
  if(!frozen.length||frozen.length>7||new Set(frozen.map(row=>row.date)).size!==frozen.length)throw new Error('planning_empty_selection');
  const completed: Array<PlanningScheduleResult['completed'][number]> = [];
  const failed: Array<PlanningScheduleResult['failed'][number]> = [];
  for(const selection of frozen){
    try{
      const receipt=await commitPlanningDay(owner,selection.date,selection.planId,selection.planId,'schedule',rpc);
      completed.push({selection,receipt});
    }catch(error){failed.push({selection,error});}
  }
  return {completed,failed};
}

export function describePlanningFailure(error:unknown,es:boolean):string{
  const message=typeof error==='object'&&error!==null&&'message' in error?String(error.message):String(error??'');
  if(message.includes('planning_legacy_pending')||message.includes('planning_legacy_match'))return es
    ?'Hay comidas que no se pueden vincular con seguridad. Revísalas en Food; no se modificaron.'
    :'Some meals could not be matched safely. Review them in Food; they were not changed.';
  if(message.includes('planning_no_source_day'))return es?'El plan no tiene menú para esa fecha.':'The plan has no menu for that date.';
  if(message.includes('planning_empty_plan'))return es?'El menú está vacío.':'The menu is empty.';
  if(message.includes('planning_assignment_changed'))return es?'La asignación cambió. Actualiza la semana.':'The assignment changed. Refresh the week.';
  if(message.includes('planning_owner_changed'))return es?'La cuenta cambió.':'The account changed.';
  return es?'No se pudo confirmar el cambio.':'The change could not be confirmed.';
}
