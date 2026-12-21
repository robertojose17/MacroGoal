import { supabase } from '@/lib/supabase/client';
import { reconcileProfileTimezone } from '@/utils/profileTimezoneReconcile';

/** Only the verified owner can reconcile the device zone; no local cache proves server state. */
export async function syncProfileTimezone(owner: string, isCurrent: () => boolean):Promise<string|null> {
  if(!owner||!isCurrent())return null;
  const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const isOwnerCurrent=async()=>{
    if(!isCurrent())return false;
    const result=await supabase.auth.getUser();
    return isCurrent()&&!result.error&&result.data.user?.id===owner;
  };
  return reconcileProfileTimezone(owner,timezone,{
    isOwnerCurrent,
    read:async()=>{
      const {data,error}=await supabase.from('users').select('id,timezone').eq('id',owner).maybeSingle();
      if(error)throw Error('timezone_sync_unverified');
      return data;
    },
    compareAndSet:async(previous,replacement)=>{
      if(!isCurrent())return null;
      const scoped=supabase.from('users').update({timezone:replacement}).eq('id',owner);
      const query=previous===null?scoped.is('timezone',null):scoped.eq('timezone',previous);
      const {data,error}=await query.select('id,timezone').maybeSingle();
      if(error)throw Error('timezone_sync_unverified');
      return data;
    }
  });
}
