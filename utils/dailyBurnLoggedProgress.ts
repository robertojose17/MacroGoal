/** Owner-visible log counts, not authorization or a second expenditure estimate. */
const DAY=86400000;
const day=(x:unknown)=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x?Date.parse(x)/DAY:null;
const date=(n:number)=>new Date(n*DAY).toISOString().slice(0,10);
export function dailyBurnLogWindow(timezone:string,journeyStartDate:string|null,now:Date){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const part=(k:string)=>parts.find(p=>p.type===k)?.value;
 const today=day(`${part('year')}-${part('month')}-${part('day')}`);
 const start=journeyStartDate===null?null:day(journeyStartDate);
 if(today===null||(journeyStartDate!==null&&(start===null||start>today)))throw Error('daily_burn_dates_unverified');
 return {today:date(today),firstDate:date(Math.max(today-29,start??today-29))};
}
export function summarizeDailyBurnLogs(
 window:{today:string;firstDate:string},weights:readonly {date:string;weight:number|null}[],
 meals:readonly {date:string;meal_items:readonly {calories:number|null;is_scheduled:boolean|null}[]}[],
){
 const inWindow=(d:string)=>day(d)!==null&&d>=window.firstDate&&d<window.today;
 const completed=[...new Set(weights.filter(w=>inWindow(w.date)&&typeof w.weight==='number'&&w.weight>=30&&w.weight<=350).map(w=>w.date))].sort();
 const today=day(window.today)!,first=completed[0],last=completed.at(-1),span=first&&last?day(last)!-day(first)!:0;
 const foodDates=new Set(meals.filter(m=>inWindow(m.date)&&m.meal_items.some(i=>i.is_scheduled===false&&Number.isFinite(i.calories)&&(i.calories??0)>0)).map(m=>m.date));
 const diaryMissing=first&&last?Array.from({length:span},(_,i)=>date(day(first)!+i)).filter(d=>!foodDates.has(d)):[];
 const longestGap=Math.max(0,...completed.slice(1).map((d,i)=>day(d)!-day(completed[i])!));
 const deficientWeeks=first&&last?Array.from({length:Math.floor(span/7)},(_,i)=>day(last)!-7*i).filter(end=>completed.filter(d=>day(d)!>end-7&&day(d)!<=end).length<2).length:0;
 return {
  weightDays:completed.length,spanDays:span,
  todaySaved:weights.some(w=>w.date===window.today&&typeof w.weight==='number'&&w.weight>=30&&w.weight<=350),
  recent:!!last&&today-day(last)!<=3,
  longestGap,deficientWeeks,foodDays:foodDates.size,diaryMissing,
  diary:span>0?{loggedDays:span-diaryMissing.length,days:span}:null,
 };
}
export type DailyBurnLoggedProgress=ReturnType<typeof summarizeDailyBurnLogs>;
