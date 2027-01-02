// Private paid observation endpoint; not a deferral/cancellation endpoint.
// Deliberately off by default, deploy only as an independently reviewed service.
import {createClient} from 'npm:@supabase/supabase-js@2.83.0';
import {timingSafeEqual,createHash} from 'node:crypto';
import {createGooglePlayAccessTokenReader} from './google-service-token.ts';
import {runDueGooglePaid} from './google-paid-runner.ts';
const hash=(s:string)=>createHash('sha256').update(s,'utf8').digest();
const env=(s:string)=>Deno.env.get(s)??'';
const readToken=createGooglePlayAccessTokenReader(()=>{
 const raw=JSON.parse(env('GOOGLE_REWARDS_SERVICE_ACCOUNT_JSON'));
 return {email:typeof raw.client_email==='string'?raw.client_email:'',privateKey:typeof raw.private_key==='string'?raw.private_key:'',expectedEmail:env('GOOGLE_REWARDS_SERVICE_ACCOUNT_EMAIL')};
});
const RELEASE_LOCKED=true;
Deno.serve(async req=>{
 const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
 if(RELEASE_LOCKED)return reply(503,{state:'disabled'});
 if(req.method!=='POST')return reply(405,{state:'closed'});
 const expected=env('REWARDS_ANDROID_PAID_WORKER_AUTHORIZATION'),provided=req.headers.get('authorization')??'';
 if(!expected||!provided||!timingSafeEqual(hash(provided),hash(expected)))return reply(401,{state:'closed'});
 if(env('REWARDS_ANDROID_PAID_WORKER_ENABLED')!=='true')return reply(503,{state:'closed'});
 if(new URL(req.url).search||req.body!==null)return reply(400,{state:'closed'});
 const url=env('SUPABASE_URL'),key=env('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||!key)return reply(503,{state:'unavailable'});
 const service=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const result=await runDueGooglePaid(service,{rcReadKey:env('REVENUECAT_API_KEY_V2'),readToken});
 return reply(result.state==='unavailable'?503:200,result);
});
