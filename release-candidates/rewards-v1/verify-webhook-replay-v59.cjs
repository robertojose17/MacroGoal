const fs=require('fs'),ts=require('typescript'),assert=require('node:assert/strict');
const candidate=fs.existsSync(__dirname+'/webhook-v59-closed.ts')?'webhook-v59-closed.ts':'revenuecat-webhook-v59.CLOSED.CANDIDATE.ts';
const source=fs.readFileSync(__dirname+'/'+candidate,'utf8');
let handler,state;
const auth='fixture-auth-not-a-real-secret';
const Deno={env:{get:k=>({REVENUECAT_WEBHOOK_AUTHORIZATION:auth,SUPABASE_URL:'mock',SUPABASE_SERVICE_ROLE_KEY:'mock',ACCOUNT_ERASURE_WRITER_FENCE_ENABLED:'true'})[k]}};
function table(name){
 let verb='select',value;
 function execute(){
  if(verb==='insert'&&name==='revenuecat_events'){
   if(state.eraseAfterFence){state.erased=true;state.expiry=null;state.userType=null;return {data:null,error:null};}
   if(state.rawNoRowOnReplay&&state.raw.some(x=>x.raw_event.event.id===value.raw_event.event.id))return {data:null,error:null};
   state.raw.push(value);return {data:{id:'raw-'+state.raw.length},error:null};
  }
  if(verb==='upsert'&&name==='subscriptions'){
   if(state.failMirror-- >0)return {data:null,error:{code:'XX000'}};
   if(state.erased)return {data:null,error:null};
   state.expiry=value.expiration_at;return {data:{id:'subscription'},error:null};
  }
  if(verb==='update'&&name==='users'){
   if(state.failProfile-- >0)return {data:null,error:{code:'XX000'}};
   if(!state.erased)state.userType=value.user_type;return {data:null,error:null};
  }
  if(name==='referrals'){
   if(verb==='select')return {data:state.referral&&!state.converted?{id:'r',referrer_id:'f',referred_id:'u'}:null,error:null};
   if(verb==='update'){if(state.failConverted-- >0)return {data:null,error:{code:'XX000'}};state.converted=true;}
  }
  if(name==='referral_commissions'&&verb==='insert'){state.commissions.push(value);return {data:null,error:null};}
  return {data:null,error:null};
 }
 const chain={select(){return chain},eq(){return chain},in(){return chain},order(){return chain},limit(){return chain},insert(v){verb='insert';value=v;return chain},upsert(v){verb='upsert';value=v;return chain},update(v){verb='update';value=v;return chain},maybeSingle:async()=>execute(),then(resolve,reject){return Promise.resolve(execute()).then(resolve,reject)}};return chain;
}
const supabase={from:table,rpc:async()=>({data:state.erased?'blocked':'pass',error:null})};
const fakeRequire=id=>id.includes('/http/server.ts')?{serve:f=>{handler=f}}:id.includes('supabase-js')?{createClient:()=>supabase}:require(id);
new Function('require','exports','Deno','console',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(fakeRequire,{},Deno,{log(){},warn(){},error(){}});
function reset(overrides={}){state={raw:[],expiry:new Date(1801440000000).toISOString(),userType:'premium',failMirror:0,failProfile:0,referral:false,converted:false,failConverted:0,commissions:[],erased:false,eraseAfterFence:false,rawNoRowOnReplay:false,...overrides};}
const base={id:'fixture-event-1',type:'RENEWAL',app_user_id:'u',original_app_user_id:'u',product_id:'macrogoal_premium:01-monthly',period_type:'NORMAL',environment:'PRODUCTION',store:'PLAY_STORE',price:9.99,price_in_purchased_currency:9.99,currency:'USD',entitlement_ids:['premium'],purchased_at_ms:1801440000000,expiration_at_ms:1804118400000};
const extension={...base,type:'SUBSCRIPTION_EXTENDED',price:0,price_in_purchased_currency:0};
async function run(event){const r=await handler(new Request('https://example.invalid',{method:'POST',headers:{Authorization:auth},body:JSON.stringify({event})}));return {status:r.status,body:await r.json()};}
const target=new Date(base.expiration_at_ms).toISOString();
(async()=>{
 reset({failMirror:1});let r=await run(extension);assert.equal(r.status,200);assert.notEqual(state.expiry,target);assert.equal(state.commissions.length,0);assert.equal(state.raw.length,1);console.log('1. Confirmed: extension mirror error acknowledged as success.');
 r=await run(extension);assert.equal(r.status,200);assert.equal(state.expiry,target);assert.equal(state.raw.length,2);console.log('2. Actual no unique provider-event index: same ID can insert duplicate raw event.');
 reset({failMirror:1,rawNoRowOnReplay:true});await run(extension);r=await run(extension);assert.equal(r.status,200);assert.notEqual(state.expiry,target);console.log('3. Hypothetical no-row duplicate path acknowledges incomplete extension; bare 503 is insufficient.');
 reset({userType:'free',failProfile:1});r=await run(base);assert.equal(r.status,200);assert.equal(state.userType,'free');assert.equal(state.expiry,target);console.log('4. Paid renewal profile error acknowledged even though profile stayed Free.');
 r=await run(base);assert.equal(r.status,200);assert.equal(state.userType,'premium');assert.equal(state.raw.length,2);console.log('5. Same ID replay can recover profile but duplicates raw event.');
 reset({referral:true,failConverted:1});await run(base);await new Promise(resolve=>setTimeout(resolve,5));await run(base);assert.equal(state.commissions.length,2);console.log('6. Legacy timestamp-based referral IDs permit duplicates after failed conversion marker (mock of webhook path, does not model DB triggers).');
 reset();const newer={...extension,id:'newer',expiration_at_ms:1806796800000};await run(newer);await run(extension);assert.equal(state.expiry,target);console.log('7. Delayed older extension can regress mirror expiry.');
 reset({eraseAfterFence:true});r=await run(extension);assert.equal(r.status,200);assert.equal(state.expiry,null);assert.equal(state.raw.length,0);r=await run(extension);assert.equal(r.status,200);assert.equal(state.expiry,null);console.log('8. Erasure-trigger no-row and blocked RPC may legitimately acknowledge; never replay blindly.');
 console.log('8 verified behavior checks (synthetic handler, not production traffic or a fix).');
})().catch(e=>{console.error(e);process.exit(1)});
