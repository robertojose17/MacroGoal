import {planningDateDisplay,planningWeekDates} from './planningCalendar';

export const WEEKLY_PLAN_LIMIT='weekly_plan_limit';
export const WEEKLY_DAY_LIMIT='weekly_day_limit';
export type PlanningOffer = 'week'|'grocery'|'create';
export function isPlanningOffer(value:unknown):value is PlanningOffer {
  return value==='week'||value==='grocery'||value==='create';
}
/** Grandfather saved dates; do not treat changing the menu on the same date as adding a day. */
export function addingAnotherDate(target:string, assigned:readonly string[]) {
  const span=planningWeekDates(0,planningDateDisplay(target));
  return !assigned.includes(target) && assigned.some(date=>date>=span[0]&&date<=span[6]);
}
export function exceedsScheduleLimit(dates:readonly string[]){
  const weeks=new Map<string,string>();
  for(const date of dates){
    const monday=planningWeekDates(0,planningDateDisplay(date))[0];
    const previous=weeks.get(monday);
    if (previous && previous!==date) return true;
    weeks.set(monday,date);
  }
  return false;
}
export function isPlanningLimit(error:unknown,code:string){
  return typeof error==='object'&&error!==null&&'message' in error&&error.message===code;
}
