import {deriveDashboardJourney} from '../release-candidates/tdee-adaptive-review/dashboardJourney';
import {canonicalGoalWeight,goalWeightCardMetrics} from './canonicalGoalWeight';
import {weightFromKg} from './weightUnits';
import type {supabase} from '@/lib/supabase/client';

type ShareProfile = {id:string; timezone?:string|null; journey_start_date?:string|null; goal_weight?:number|null; journey_start_weight?:number|null; journey_restart_count?:number|null};

export async function readShareGoalWeight(db:typeof supabase, owner:string, profile:ShareProfile|null, now=new Date()) {
  if(!profile || profile.id!==owner) throw Error('weight_profile_unavailable');
  if (!profile.timezone) throw Error('weight_timezone_unavailable');
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:profile.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const byType=Object.fromEntries(parts.map(part=>[part.type,part.value]));
  const today=byType.year+'-'+byType.month+'-'+byType.day;
  const checkIns:{date:string;weight:number|null}[]=[];
  const size=500;
  let latest:string|null=null;
  // Unique (user_id,date) in production; keyset pagination avoids stale offset shifts.
  while(true) {
    let read=db.from('check_ins').select('date,weight').eq('user_id',owner).not('weight','is',null).lte('date',today);
    if(latest)read=read.gt('date',latest);
    const page=await read.order('date',{ascending:true}).limit(size);
    if(page.error || !page.data)throw Error('weight_checkins_unavailable');
    for(const row of page.data) {
      if(latest!==null && row.date<=latest) throw Error('weight_checkin_order');
      latest=row.date;
      checkIns.push(row);
    }
    if(page.data.length<size)break;
  }
  const journey=deriveDashboardJourney({journeyStartDate:profile.journey_start_date,startingWeightKg:profile.journey_start_weight,today,goalWeightKg:profile.goal_weight,checkIns});
  const restarted=(profile.journey_restart_count??0)>0;
  const metrics=restarted?goalWeightCardMetrics(journey,true):canonicalGoalWeight(journey);
  return {
    weightGoalProgress:metrics.percent,
    weightLost:metrics.weightLostKg===null ? 0 : Math.round(weightFromKg(metrics.weightLostKg,'lb')*10)/10,
  };
}
