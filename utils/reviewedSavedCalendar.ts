type Mode='planning'|'onboarding';
type State='available'|'assigned'|'occupied'|'removed'|'stale';
type ResultState='assigned'|'occupied'|'stale'|'out_of_range'|'operation_conflict'|'retry';
export type Window={mode:Mode;preview_id:string;calendar_context:{today:string;timezone:string};dates:{date:string;state:State;version:number}[]};
export type Operation={date:string;operation_id:string;expected_version:number};
export type Outcome={date:string;operation_id:string;state:ResultState;version?:number};
const day=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T12:00Z'))&&new Date(x+'T12:00Z').toISOString().slice(0,10)===x;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const version=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const states=new Set(['available','assigned','occupied','removed','stale']);
const outcomes=new Set(['assigned','occupied','stale','out_of_range','operation_conflict','retry']);
export function parseWindow(raw:any,preview:string,mode:Mode):Window|null {
 if(!uuid.test(preview)||raw?.preview_id!==preview||raw.reviewed_daily_contract!==1||raw.mode!==mode||
    !day(raw.calendar_context?.today)||typeof raw.calendar_context.timezone!=='string'||!raw.calendar_context.timezone||
    !Array.isArray(raw.dates))return null;
 const today=raw.calendar_context.today, start=+new Date(today+'T12:00Z');
 const count=mode==='onboarding'?7:15-(new Date(start).getUTCDay()||7);
 if(raw.dates.length!==count||raw.dates.some((row:any,i:number)=>row?.date!==new Date(start+i*86400000).toISOString().slice(0,10)||!states.has(row.state)||!version(row.version)))return null;
 return {mode,preview_id:preview,calendar_context:{today,timezone:raw.calendar_context.timezone},
   dates:raw.dates.map(({date,state,version}:Window['dates'][number])=>({date,state,version}))};
}
export function beginAssignment(window:Window,selected:string[],generateId:()=>string):Operation[] {
 if(!selected.length||selected.length>7||new Set(selected).size!==selected.length)return [];
 const rows=selected.map(date=>window.dates.find(row=>row.date===date));
 if(rows.some(row=>!row||!['available','removed'].includes(row.state)))return [];
 const ops=rows.map(row=>({date:row!.date,expected_version:row!.version,operation_id:generateId()}));
 return ops.every(op=>uuid.test(op.operation_id))&&new Set(ops.map(op=>op.operation_id.toLowerCase())).size===ops.length?ops:[];
}
export function parseAssignment(raw:any,window:Window,ops:Operation[]):Outcome[]|null {
 if(raw?.reviewed_daily_contract!==1||raw.preview_id!==window.preview_id||raw.mode!==window.mode||
    raw.calendar_context?.today!==window.calendar_context.today||raw.calendar_context?.timezone!==window.calendar_context.timezone||
    !Array.isArray(raw.results)||raw.results.length!==ops.length)return null;
 const map=new Map(ops.map(op=>[op.operation_id,op.date]));const parsed:Outcome[]=[];
 for(const r of raw.results){
  if(!map.has(r?.operation_id)||map.get(r.operation_id)!==r.date||!outcomes.has(r.state)||(r.version!==undefined&&!version(r.version))||(r.state==='assigned'&&!version(r.version)))return null;
  map.delete(r.operation_id);parsed.push({date:r.date,operation_id:r.operation_id,state:r.state,version:r.version});
 }
 return parsed;
}
export function retryAssignment(ops:Operation[],results:Outcome[]|null){
 if(!results)return ops;
 const failures=new Set(results.filter(row=>row.state==='retry').map(row=>row.operation_id));
 return ops.filter(op=>failures.has(op.operation_id));
}
export function showDate(date:string,lang:string) {
 return new Date(date+'T12:00Z').toLocaleDateString(lang,{timeZone:'UTC',weekday:'long',month:'short',day:'numeric'});
}


export function parseRemoval(raw:any,window:Window,operation:{date:string;expected_version:number}) {
 const receipt=raw?.result;
 if(raw?.reviewed_daily_contract!==1||raw.preview_id!==window.preview_id||raw.mode!==window.mode||
   raw.calendar_context?.today!==window.calendar_context.today||raw.calendar_context?.timezone!==window.calendar_context.timezone||
   receipt?.date!==operation.date||!window.dates.some(row=>row.date===operation.date&&row.state==='assigned'&&row.version===operation.expected_version)||
   receipt.state!=='removed'||!version(receipt.version)||receipt.version<operation.expected_version||receipt.version>operation.expected_version+1)return null;
 return {date:operation.date,version:receipt.version};
}
