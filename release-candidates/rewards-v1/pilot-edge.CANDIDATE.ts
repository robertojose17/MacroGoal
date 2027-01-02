// Candidate entrypoint for a newly deployed, restricted rewards-pilot slug.
// Live common-premium-authority v8 uses the same service-owned version/QA scope
// and server-only REVENUECAT_API_KEY_V2; never call a paid or mutation endpoint.
import {createClient} from 'npm:@supabase/supabase-js@2.83.0';
import {createPilotHandler,verifyEmptyRevenueCatHistory,type PilotCheck} from './pilot-preassignment.ts';
const url=Deno.env.get('SUPABASE_URL')??'',key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'';
const RELEASE_LOCKED=true;
const enabled=()=>!RELEASE_LOCKED&&Deno.env.get('REWARDS_PILOT_ENTRY_ENABLED')==='true';
const client=()=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
Deno.serve(createPilotHandler({
 authenticate:async token=>{
   if(!enabled()||!url||!key)return null;
   const {data,error}=await client().auth.getUser(token);
   return error?null:data.user;
 },
 preflight:async(owner,slot)=>{
   const {data,error}=await client().rpc('rewards_pilot_preflight_v1',{p_owner:owner,p_store:slot.store,p_product:slot.product});
   if(error)throw Error('preflight unavailable');return data as PilotCheck;
 },
 history:owner=>verifyEmptyRevenueCatHistory(owner,Deno.env.get('REVENUECAT_API_KEY_V2')??''),
 assign:async(owner,slot,version,checkedAt)=>{
   if(!enabled())return 'closed';
   const {data,error}=await client().rpc('rewards_pilot_assign_verified_v1',{p_owner:owner,p_store:slot.store,p_product:slot.product,p_version:version,p_observed_at:new Date(checkedAt).toISOString()});
   if(error)throw Error('assignment unavailable');return data;
 },
 now:Date.now
}));
