type ReadZone = { id: string; timezone: string | null };
type TimezoneServices = {
  isOwnerCurrent: () => Promise<boolean>;
  read: () => Promise<ReadZone | null>;
  compareAndSet: (previous: string | null, replacement: string) => Promise<ReadZone | null>;
};
export function canonicalTimezone(raw: unknown): string | null {
  if(typeof raw!=='string'||!raw.trim()||/^[+-]/.test(raw)||raw.length>128)return null;
  try{return new Intl.DateTimeFormat('en',{timeZone:raw}).resolvedOptions().timeZone || null;}catch{return null;}
}
export async function reconcileProfileTimezone(owner:string,deviceZone:string,api:TimezoneServices):Promise<string|null> {
  const expected=canonicalTimezone(deviceZone);
  if(!expected)throw Error('timezone_unavailable');
  if(!owner||!await api.isOwnerCurrent())return null;
  const current=await api.read();
  if(!await api.isOwnerCurrent())return null;
  if(current?.id!==owner)throw Error('timezone_sync_unverified');
  if(canonicalTimezone(current.timezone)===expected)return expected;
  const applied=await api.compareAndSet(current.timezone,expected);
  if(!await api.isOwnerCurrent())return null;
  if(applied?.id===owner&&canonicalTimezone(applied.timezone)===expected)return expected;
  // A second device may have just written the same zone. Read and verify, but don't
  // overwrite a newer different value or rewrite any saved date.
  const latest=await api.read();
  if(!await api.isOwnerCurrent())return null;
  if(latest?.id===owner&&canonicalTimezone(latest.timezone)===expected)return expected;
  throw Error('timezone_sync_unverified');
}
