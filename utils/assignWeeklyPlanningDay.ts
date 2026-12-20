import type {beginAssignment as begin,parseAssignment as parseResult,parseWindow as parseCalendar} from './reviewedSavedCalendar';

type Dependencies<T>={
 legacyAssign:()=>Promise<T>;
 reviewedRequest:(body:Record<string,unknown>)=>Promise<any>;
 parseWindow:typeof parseCalendar;
 beginAssignment:typeof begin;
 parseAssignment:typeof parseResult;
 planId:string;
 priorPlanId:string|null;
 date:string;
 allowReviewed:boolean;
 matchesTimezone:(zone:string)=>boolean;
 newOperationId:()=>string;
};

export async function assignWeeklyPlanningDay<T>({
 legacyAssign,reviewedRequest,parseWindow,beginAssignment,parseAssignment,
 planId,priorPlanId,date,allowReviewed,matchesTimezone,newOperationId,
}:Dependencies<T>){
 try {return await legacyAssign();}
 catch(error) {
   const guard=error as {code?:string;message?:string}|null;
   if(guard?.code!=='42501'||guard.message!=='planning_reviewed_writer_required'||!allowReviewed||priorPlanId!==null)throw error;
 }
 const raw=await reviewedRequest({entrypoint:'reviewed_calendar_read_plan',reviewed_daily_contract:1,plan_id:planId,date});
 if(raw?.plan_id!==planId||raw.date!==date)throw Error('planning_assignment_changed');
 const window=parseWindow(raw,raw.preview_id,'planning');
 if(!window||!matchesTimezone(window.calendar_context.timezone))throw Error('planning_assignment_changed');
 const [op]=beginAssignment(window,[date],newOperationId);
 if(!op||!matchesTimezone(window.calendar_context.timezone))throw Error('planning_assignment_changed');
 const result=await reviewedRequest({entrypoint:'reviewed_calendar_assign',reviewed_daily_contract:1,
   preview_id:window.preview_id,mode:window.mode,calendar_context:window.calendar_context,
   confirmed:true,operations:[op]});
 const receipt=parseAssignment(result,window,[op])?.[0];
 if(receipt?.state!=='assigned'||receipt.version!==op.expected_version+1)throw Error('planning_assignment_changed');
 return {date:receipt.date,version:receipt.version};
}
