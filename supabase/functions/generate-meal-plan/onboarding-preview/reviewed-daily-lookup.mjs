import {publicFull,publicPreview} from './public-reviewed-plan.mjs';
import {createDailyReservations,serviceDailyStore} from './daily-reservations.mjs';
export async function lookupReservedDaily({owner,body,reply,serviceDb,verifiedPremium}) {
  if(body.reviewed_daily_contract!==1 ||
     !['onboarding_resume','onboarding_unlock'].includes(body.entrypoint) ||
     Object.keys(body).some(key=>!['reviewed_daily_contract','entrypoint','preview_id'].includes(key)))
    return reply({error:'invalid_reviewed_daily_request'},400);
  try {
    const api=createDailyReservations({...serviceDailyStore(serviceDb),mayUnlock:verifiedPremium});
    if(body.entrypoint==='onboarding_resume')
      return reply({reviewed_daily_contract:1,preview:publicPreview(await api.resume(owner,body.preview_id))});
    return reply({reviewed_daily_contract:1,...publicFull(await api.unlock(owner,body.preview_id))});
  } catch(e){
    if(e?.message==='preview_not_found')return reply({error:'preview_not_found'},404);
    if(e?.message==='premium_required')return reply({error:'premium_required'},403);
    return reply({error:'preview_unavailable'},503);
  }
}

