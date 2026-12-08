/** Keep menu-day identity separate from the selected destination date. */
export type DatedPlanSelection = { date: string; planId: string };
export type DatedPlanItem = { date: string; calories: number; protein: number; carbs: number; fats: number };
export type PlanningMacros = Omit<DatedPlanItem,'date'>;
const keys = ['calories','protein','carbs','fats'] as const;
const zero = (): PlanningMacros => ({calories:0,protein:0,carbs:0,fats:0});

export function planItemGroups<T extends {date:string}>(rows: readonly T[]) {
  const groups=new Map<string,T[]>();
  for(const row of rows){
    const bucket=groups.get(row.date);
    if(bucket)bucket.push(row);
    else groups.set(row.date,[row]);
  }
  return [...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([date,items])=>({date,items}));
}

export function averagePlanningMacros<T extends DatedPlanItem>(
  days: readonly DatedPlanSelection[],
  rowsByPlan: ReadonlyMap<string,readonly T[]> | Readonly<Record<string,readonly T[]>>,
  selectDay: (rows: readonly T[],day: string)=>readonly T[],
): (PlanningMacros & {assignedDays:number}) | null {
  const counts=new Set<string>();
  const totals=zero();
  for(const {date,planId} of days){
    if(counts.has(date))return null; // same destination must not be counted twice
    counts.add(date);
    const map=rowsByPlan as ReadonlyMap<string,readonly T[]>;
    const named=rowsByPlan as Readonly<Record<string,readonly T[]>>;
    const rows=typeof map.get==='function'?map.get(planId):Object.hasOwn(named,planId)?named[planId]:undefined;
    const items=rows?selectDay(rows,date):[];
    if(!items.length)return null; // don't claim a complete average from missing days
    for(const row of items)for(const key of keys){
      const amount=row[key];
      if(typeof amount!=='number'||!Number.isFinite(amount)||amount<0)return null;
      totals[key]+=amount;
      if(!Number.isFinite(totals[key]))return null;
    }
  }
  if(counts.size)for(const key of keys)totals[key]=Math.round(totals[key]/counts.size);
  return {...totals,assignedDays:counts.size};
}

export function planningGroceryDates(raw: unknown): string[] {
  if(typeof raw!=='string' || raw.length>1500)return [];
  try{
    const values=JSON.parse(raw);
    if(!Array.isArray(values)||values.length>62)return [];
    return [...new Set(values.filter((date):date is string=>{
      if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
      const parsed=new Date(date+'T12:00:00Z');
      return Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===date;
    }))].sort();
  }catch{return [];}
}
