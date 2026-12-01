export function validCalendarDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
export function calendarAge(birth: string, today: string): number | null {
  if (!validCalendarDay(birth) || !validCalendarDay(today) || birth > today) return null;
  return Number(today.slice(0, 4)) - Number(birth.slice(0, 4)) - (today.slice(5) < birth.slice(5) ? 1 : 0);
}
export function dateYearsAgo(iso: string, years: number) {
  const [y,m,d] = iso.split('-').map(Number);
  const year = y-years;
  const maxDay = new Date(Date.UTC(year,m,0)).getUTCDate();
  return [year,m,Math.min(d,maxDay)].map(n=>String(n).padStart(2,'0')).join('-');
}
export function profileCalendarToday(timezone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  return ['year','month','day'].map(type=>parts.find(p=>p.type===type)?.value).join('-');
}
