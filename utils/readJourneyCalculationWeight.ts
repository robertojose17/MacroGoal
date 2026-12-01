import type {supabase} from '@/lib/supabase/client';
import {authEntryDeadline} from './authEntryDeadline';
import {profileCalendarToday,validCalendarDay} from './birthDate';
import {validJourneyWeight} from './profileJourneyWeights';

type JourneyProfile={id:string;timezone:string|null;journey_start_date:string|null;journey_start_weight:number|null;current_weight:number|null;journey_restart_count:number|null};
/** Explicit target review only: don't re-use the last journey's weight or synthesize a weigh-in. */
export async function readJourneyCalculationWeight(db:typeof supabase,profile:JourneyProfile,isCurrent:()=>boolean,now=new Date()){
 const {id,timezone,journey_start_date:start}=profile;
 if(!isCurrent()||!timezone)throw Error('Verify your account and journey date before adjusting targets.');
 const today=profileCalendarToday(timezone,now);
 if(!validCalendarDay(today)||start!==null&&(!validCalendarDay(start)||start>today))throw Error('Verify your journey date before adjusting targets.');
 const before=await authEntryDeadline(db.auth.getUser(),7000);
 if(!isCurrent()||before?.error||before?.data.user?.id!==id)throw Error('Account changed. Reopen this screen.');
 let query=db.from('check_ins').select('weight,date').eq('user_id',id).not('weight','is',null).lte('date',today);
 if(start)query=query.gte('date',start);
 const read=await authEntryDeadline(query.order('date',{ascending:false}).limit(1).maybeSingle(),7000);
 if(!isCurrent()||!read||read.error)throw Error('Could not verify your latest weigh-in. Your targets were not changed.');
 const after=await authEntryDeadline(db.auth.getUser(),7000);
 if(!isCurrent()||after?.error||after?.data.user?.id!==id)throw Error('Account changed. Reopen this screen.');
 if(read.data){
  if(!validCalendarDay(read.data.date)||read.data.date>today||start&&read.data.date<start||!validJourneyWeight(read.data.weight))
   throw Error('Could not verify your latest weigh-in. Your targets were not changed.');
  return read.data.weight;
 }
 if(start&&validJourneyWeight(profile.journey_start_weight))return profile.journey_start_weight;
 if(!start&&(profile.journey_restart_count??0)===0&&validJourneyWeight(profile.current_weight))return profile.current_weight;
 throw Error('Set a starting weight in Profile or log a weigh-in before adjusting targets.');
}
