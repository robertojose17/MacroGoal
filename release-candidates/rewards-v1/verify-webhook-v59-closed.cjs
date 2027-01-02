const fs=require('fs'),ts=require('typescript'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/revenuecat-webhook-v59.CLOSED.CANDIDATE.ts','utf8');
const tr=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.equal(tr.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
let handler,dbCalls,oldEvent;
const auth='fixture-auth-not-a-real-secret';
const Deno={env:{get:k=>({REVENUECAT_WEBHOOK_AUTHORIZATION:auth,SUPABASE_URL:'mock',SUPABASE_SERVICE_ROLE_KEY:'mock',ACCOUNT_ERASURE_WRITER_FENCE_ENABLED:'true',REWARDS_PAID_CAPTURE_ENABLED:'true'})[k]}};
function table(name){let verb='select',value;const chain={select(){return chain},eq(){return chain},in(){return chain},order(){return chain},limit(){return chain},insert(v){verb='insert';value=v;dbCalls.push({name,verb,value});return chain},upsert(v){verb='upsert';value=v;dbCalls.push({name,verb,value});return chain},update(v){verb='update';value=v;dbCalls.push({name,verb,value});return chain},maybeSingle:async()=>({data:name==='revenuecat_events'&&verb==='insert'?{id:'fake-event'}:name==='revenuecat_events'?oldEvent:name==='referrals'?{id:'fake-referral',referrer_id:'fake-referrer',referred_id:'fake-owner'}:null,error:null}),then(resolve,reject){return Promise.resolve({data:null,error:null}).then(resolve,reject)}};return chain}
const supabase={from:table,rpc:async(name)=>{dbCalls.push({name,verb:'rpc'});return {data:'pass',error:null}}};
const fakeRequire=(id)=>id.includes('/http/server.ts')?{serve:f=>{handler=f}}:id.includes('supabase-js')?{createClient:()=>supabase}:require(id);
new Function('require','exports','Deno','console',tr.outputText)(fakeRequire,{},Deno,{log(){},warn(){},error(){}});
const event={type:'INITIAL_PURCHASE',app_user_id:'fake-owner',original_app_user_id:'fake-owner',product_id:'macrogoal_premium:01-monthly',period_type:'NORMAL',environment:'PRODUCTION',store:'PLAY_STORE',price:9.99,price_in_purchased_currency:9.99,currency:'USD',entitlement_ids:['premium'],purchased_at_ms:1798761600000,expiration_at_ms:1801440000000};
async function run(e,header=auth,prior=null){dbCalls=[];oldEvent=prior;const r=await handler(new Request('https://example.invalid',{method:'POST',headers:{Authorization:header},body:JSON.stringify({event:e})}));return {status:r.status,body:await r.json(),calls:dbCalls}}
const commissions=x=>x.calls.filter(c=>c.name==='referral_commissions'||c.name==='affiliate_commissions');
const premium=x=>x.calls.some(c=>c.name==='users'&&c.verb==='update'&&c.value.user_type==='premium');
(async()=>{
let v=await run(event,'wrong');assert.equal(v.status,401);assert.equal(v.calls.length,0);
v=await run({...event,type:'TEST'});assert.equal(v.status,200);assert.equal(v.calls.length,0);
v=await run(event);assert.equal(v.status,200);assert.equal(v.body.amount_usd,9.99);assert.equal(commissions(v).length,1);assert.ok(premium(v));assert.ok(!v.calls.some(x=>x.name==='rewards_capture_google_paid_v2'));
for (const e of [{...event,price:0,price_in_purchased_currency:0},{...event,price:null},{...event,price_in_purchased_currency:null},{...event,period_type:'TRIAL'},{...event,environment:'SANDBOX'},{...event,store:'PROMOTIONAL'}]){v=await run(e);assert.equal(v.status,200);assert.equal(v.body.amount_usd,0);assert.equal(commissions(v).length,0);assert.ok(premium(v))}
v=await run({...event,type:'RENEWAL',price:7.99,price_in_purchased_currency:10.99,currency:'CAD'});assert.equal(v.status,200);assert.equal(v.body.amount_usd,7.99);assert.equal(commissions(v)[0].value.purchase_amount,7.99);
v=await run({...event,type:'SUBSCRIPTION_EXTENDED',expiration_at_ms:1804118400000});assert.equal(v.status,200);assert.equal(v.body.amount_usd,0);assert.equal(commissions(v).length,0);assert.ok(!premium(v));assert.ok(v.calls.some(x=>x.name==='subscriptions'&&x.verb==='upsert'&&x.value.expiration_at));
const transfer={...event,type:'TRANSFER',transferred_from:['fake-old'],transferred_to:['fake-owner']};
v=await run(transfer,auth,{product_id:event.product_id,event_type:'SUBSCRIPTION_EXTENDED',raw_event:{event:{...event,type:'SUBSCRIPTION_EXTENDED'}},amount_usd:9.99});assert.equal(v.status,200);assert.equal(commissions(v).length,0);
v=await run(transfer,auth,{product_id:event.product_id,event_type:'INITIAL_PURCHASE',raw_event:{event},amount_usd:99.99});assert.equal(v.status,200);assert.equal(commissions(v)[0].value.purchase_amount,9.99);
console.log('13 synthetic end-to-end webhook paths passed; actual live webhook unchanged');
})().catch(e=>{console.error(e);process.exit(1)});
