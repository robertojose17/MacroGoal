import AsyncStorage from '@react-native-async-storage/async-storage';
import {supabase} from '@/lib/supabase/client';
import {premiumEntry} from './premiumCheckpoints';
import {planningDateDisplay,planningWeekDates} from './planningCalendar';
import {addingAnotherDate,WEEKLY_DAY_LIMIT,type PlanningOffer} from './weeklyPremiumPolicy';

export type PlanningAccess={ownerId:string|null;isPremium:boolean;loading:boolean;error:string|null};
export function planningAccessFor(access:PlanningAccess,owner:string|null){
  if (!owner || access.ownerId!==owner || access.loading || access.error) throw Error('planning_access_unavailable');
  return access.isPremium;
}
export function planningUpgrade(offer:PlanningOffer){
  const route=premiumEntry(offer==='week'?'template_plan':'feature_gate');
  return {...route,params:{...route.params,planningOffer:offer}};
}
const scheduledDateKey=(owner:string,monday:string)=>'@macrogoal:free-planning-day-v1:'+owner+':'+monday;
export async function rememberFreeScheduledDate(owner:string,date:string){
  const week=planningWeekDates(0,planningDateDisplay(date))[0];
  await AsyncStorage.setItem(scheduledDateKey(owner,week),date);
}
export async function assertFreeAssignment(owner:string,date:string){
  const dates=planningWeekDates(0,planningDateDisplay(date));
  const {data,error}=await supabase.from('day_plan_assignments').select('date')
    .eq('user_id',owner).gte('date',dates[0]).lte('date',dates[6]);
  if(error||!data)throw Error('planning_access_unavailable');
  const remembered=await AsyncStorage.getItem(scheduledDateKey(owner,dates[0]));
  if((remembered&&remembered!==date)||addingAnotherDate(date,data.map(row=>row.date)))throw Error(WEEKLY_DAY_LIMIT);
}
