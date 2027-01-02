// Source-only private endpoint candidate. No deployed function/cron. Both
// explicit worker enable and separate apply enable are off by default.
import {createClient} from 'npm:@supabase/supabase-js@2.83.0';
import {createHash,timingSafeEqual} from 'node:crypto';
import {createGooglePlayAccessTokenReader} from './google-service-token.ts';
import {runAndroidFulfillment} from './google-fulfillment-runner.ts';
const env=(key:string)=>Deno.env.get(key)??'';
const hash=(s:string)=>createHash('sha256').update(s,'utf8').digest();
const readToken=createGooglePlayAccessTokenReader(()=>{
 const config=JSON.parse(env('GOOGLE_REWARDS_SERVICE_ACCOUNT_JSON'));
 return {email:typeof config.client_email==='string'?config.client_email:'',privateKey:typeof config.private_key==='string'?config.private_key:'',expectedEmail:env('GOOGLE_REWARDS_SERVICE_ACCOUNT_EMAIL')};
});
const RELEASE_LOCKED=true;
Deno.serve(async req=>{
 const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
 if(RELEASE_LOCKED)return reply(503,{state:'disabled'});
 if(req.method!=='POST')return reply(405,{state:'closed'});
 const expected=env('REWARDS_ANDROID_FULFILLMENT_AUTHORIZATION'),provided=req.headers.get('authorization')??'';
 if(!expected||!provided||!timingSafeEqual(hash(expected),hash(provided)))return reply(401,{state:'closed'});
 if(env('REWARDS_ANDROID_FULFILLMENT_ENABLED')!=='true')return reply(503,{state:'disabled'});
 if(new URL(req.url).search||req.body!==null)return reply(400,{state:'closed'});
 const url=env('SUPABASE_URL'),key=env('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||!key)return reply(503,{state:'unavailable'});
 const service=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const result=await runAndroidFulfillment(service,true,env('REWARDS_ANDROID_FULFILLMENT_APPLY')==='true',{rcReadKey:env('REVENUECAT_API_KEY_V2'),readToken});
 return reply(result.state==='unavailable'?503:200,result);
});
