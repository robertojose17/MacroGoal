import { toLocalDateString } from './dateUtils';

export type FoodReminderDelivery = { recipientOwner: string; localDate: string };
export function parseFoodReminderDelivery(value: unknown): FoodReminderDelivery | null {
  if (!value || typeof value !== 'object') return null;
  const {route, recipientOwner, localDate} = value as Record<string, unknown>;
  if (route !== 'food-reminder' || typeof recipientOwner !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(recipientOwner) ||
      typeof localDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(localDate)) return null;
  return {recipientOwner, localDate};
}

export function priorLocalDate(now: Date): string {
  const previous = new Date(now);
  previous.setDate(previous.getDate()-1);
  return toLocalDateString(previous);
}

export function foodReminderClock(timestamp: string | null, zone: string): string {
  if (!timestamp || !Number.isFinite(Date.parse(timestamp))) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone:zone, hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).formatToParts(new Date(timestamp));
  const hour = parts.find(x=>x.type==='hour')?.value;
  const minute = parts.find(x=>x.type==='minute')?.value;
  return hour && minute ? `${hour}:${minute}` : '';
}

export function foodReminderMinute(clock: string): number | null {
  const parsed = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(clock.trim());
  return parsed ? Number(parsed[1])*60+Number(parsed[2]) : null;
}

export function foodReminderPortion(value: string, original: number): number | null {
  if (Number(value.trim().replace(',','.'))===original && Number.isFinite(original) && original>0) return original;
  if (!/^\d+(?:[.,]\d{1,4})?$/.test(value.trim())) return null;
  const amount = Number(value.trim().replace(',','.'));
  const ratio = amount/original;
  return Number.isFinite(ratio) && ratio >= 0.01 && ratio <= 10 ? amount : null;
}

export function eligibleFoodReminderRows<T extends {is_scheduled: boolean; quantity: number|string; logged_at: string|null}>(rows: T[]): T[] {
  return rows.filter(row=>row.is_scheduled===false && Number.isFinite(Number(row.quantity)) && Number(row.quantity)>0)
    .sort((a,b)=>(a.logged_at ?? '\uffff').localeCompare(b.logged_at ?? '\uffff'));
}

/** Match Food's existing time-line grouping interval (20 minutes between entries). */
export function foodReminderSessions<T extends {logged_at: string|null}>(rows: T[]): {time:string|null; rows:T[]}[] {
  const groups: {time:string|null; rows:T[]}[]=[];
  let last = NaN;
  const timestamp = (row:T) => row.logged_at ? Date.parse(row.logged_at) : NaN;
  const sorted=[...rows].sort((a,b)=>(Number.isFinite(timestamp(a))?timestamp(a):Infinity)-(Number.isFinite(timestamp(b))?timestamp(b):Infinity));
  for(const row of sorted) {
    const next=timestamp(row);
    const current=groups[groups.length-1];
    if (!current || !Number.isFinite(next) || !Number.isFinite(last) || next-last>20*60*1000) groups.push({time:Number.isFinite(next)?row.logged_at:null,rows:[row]});
    else current.rows.push(row);
    last=next;
  }
  return groups;
}
