import type {parseWindow as readWindow,parseRemoval as readRemoval} from './reviewedSavedCalendar';

type RemovalDependencies<T> = {
 legacyRemove:()=>Promise<T>;
 reviewedRequest:(body:Record<string,unknown>)=>Promise<any>;
 parseWindow:typeof readWindow;
 parseRemoval:typeof readRemoval;
 planId:string|null;
 date:string;
 matchesTimezone:(zone:string)=>boolean;
 confirm:()=>Promise<boolean>;
};
// A reviewed removal is only attempted after the legacy RPC's explicit
// pre-mutation guard. Unknown errors and manual plans never take this path.
export async function removeWeeklyPlanningAssignment<T>({
 legacyRemove, reviewedRequest, parseWindow, parseRemoval, planId, date, matchesTimezone, confirm,
}:RemovalDependencies<T>) {
 try {return await legacyRemove();}
 catch(error) {
   const guard=error as {code?:string;message?:string}|null;
   if(guard?.code!=='42501'||guard.message!=='planning_reviewed_writer_required'||!planId)throw error;
 }
 const raw=await reviewedRequest({entrypoint:'reviewed_calendar_read_assignment',reviewed_daily_contract:1,plan_id:planId,date});
 if(raw?.plan_id!==planId||raw.date!==date)throw Error('planning_assignment_changed');
 const window=parseWindow(raw,raw.preview_id,'planning');
 const row=window?.dates.find(row=>row.date===date&&row.state==='assigned');
 if(!window||!row||!matchesTimezone(window.calendar_context.timezone))throw Error('planning_assignment_changed');
 if(!await confirm())return;
 if(!matchesTimezone(window.calendar_context.timezone))throw Error('planning_assignment_changed');
 const operation={date,expected_version:row.version};
 const receipt=await reviewedRequest({entrypoint:'reviewed_calendar_remove',reviewed_daily_contract:1,
   preview_id:window.preview_id,mode:window.mode,calendar_context:window.calendar_context,confirmed:true,...operation});
 if(!parseRemoval(receipt,window,operation))throw Error('planning_assignment_changed');
}
