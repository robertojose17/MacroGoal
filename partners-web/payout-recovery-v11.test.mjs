import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {build} from 'esbuild';
import QRCode from 'qrcode';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=await PGlite.create();
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const q=async(sql)=> (await db.query(sql)).rows;
let passed=0;
async function check(label,fn){await fn(); console.log('PASS',label);passed++}
async function as(role,n,fn){await db.exec(`set role ${role}; select set_config('test.user_id','${n?id(n):''}',false);`);try{return await fn()}finally{await db.exec('reset role')}}
const rpc=(n,args='')=>q(`select public.${n}(${args}) result`).then(x=>x[0].result);
try {
await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key,email_confirmed_at timestamptz,created_at timestamptz default now()); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user_id',true),'')::uuid$$; grant usage on schema auth to authenticated,anon;
create table public.users(id uuid primary key,is_admin boolean);
create table public.affiliate_profiles(id uuid primary key,user_id uuid,status text);
create table public.affiliate_applications(id uuid primary key);
create table public.affiliate_attributions(customer_user_id uuid);
create table public.affiliate_commissions(affiliate_profile_id uuid);
create table public.affiliate_payouts(affiliate_profile_id uuid,status text,total_amount numeric);
create table public.referrals(referred_id uuid);
create table public.revenuecat_events(app_user_id text,environment text,event_type text,amount_usd numeric,revenue_usd numeric,raw_event jsonb, store text, purchased_at timestamptz, created_at timestamptz default now(), period_type text, entitlement_ids text[]);
insert into auth.users(id,email_confirmed_at) values('${id(1)}',now()),('${id(2)}',now()),('${id(3)}',now()),('${id(4)}',null),('${id(5)}',now()),('${id(6)}',now()),('${id(7)}',now());
insert into public.users values('${id(1)}',true),('${id(2)}',false),('${id(3)}',false);
insert into public.affiliate_profiles values('${id(100)}','${id(2)}','active'),('${id(200)}','${id(3)}','approved');
insert into public.affiliate_commissions values('${id(100)}'),('${id(200)}'),('${id(200)}');
insert into public.affiliate_payouts values('${id(100)}','paid',12),('${id(200)}','paid',98),('${id(100)}','pending',20);`);
await db.exec(readFileSync(new URL('./partners-foundation.sql',import.meta.url),'utf8'));

await db.exec(readFileSync(new URL('./partners-operations.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('./partners-payout-intents.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('./partners-clicks.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('./agreement-acceptance-v5.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('./approval-v6.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('./reaccept-v7.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('./install-attribution-v10.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('./confirmed-store-metrics-v10.sql',import.meta.url),'utf8'));
await db.exec(readFileSync(new URL('./payout-recovery-v11.sql',import.meta.url),'utf8'));
const apply=(name,handle,email,terms='v2')=>rpc('partners_apply_v2',["'"+name+"'","'"+handle+"'","'"+email+"'","'"+terms+"'"].join(','));
const partner=id(5); const partner2=id(6);
const schema='macrogoal_partners_private';
const balance=n=>as('authenticated',n,()=>rpc('partners_dashboard_v2'));
const payout=(n,amount,email,confirmation)=>rpc('partners_record_paid_v2', "'" + id(n) + "'," + amount + ",'" + email + "','" + confirmation + "'");

const bundle=await build({entryPoints:[new URL('./portal.js',import.meta.url).pathname],bundle:true,write:false,format:'iife',platform:'browser',define:{__MG_PUBLIC_KEY__:JSON.stringify('fixture-only')},plugins:[{name:'test-only-backend',setup(b){b.onResolve({filter:/^@supabase\/supabase-js$/},()=>({path:'mock-db',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export function createClient(){return window.fixture}',loader:'js'}));b.onResolve({filter:/^qrcode$/},()=>({path:'mock-qr',namespace:'qr'}));b.onLoad({filter:/.*/,namespace:'qr'},()=>({contents:'export default {toCanvas: async (canvas,link)=>{canvas.dataset.link=link}}',loader:'js'}))}}]});
const html=readFileSync(new URL('../public/partners/index.html',import.meta.url),'utf8');
const endpoints={partners_program_v2:[],partners_dashboard_v8:[],partners_dashboard_v7:[],partners_reaccept_v1:['p_terms','p_accept','p_locale'],partners_admin_v7:[],partners_admin_v6:[],partners_revoke_v1:['p_partner','p_reason'],partners_click_v1:['p_slug','p_click','p_platform'],partners_apply_v3:['p_name','p_handle','p_paypal','p_terms','p_accept','p_locale'],partners_agreement_receipt_v1:[],partners_admin_agreement_status_v1:['p_partner'],partners_review_v2:['p_partner','p_decision'],partners_prepare_payout_v3:['p_partner','p_expected_cents','p_paypal'],partners_record_intent_v3:['p_intent','p_confirmation'],partners_record_intent_v4:['p_intent','p_confirmation','p_sent'],partners_cancel_intent_v1:['p_intent','p_not_sent','p_reason'],partners_correct_paypal_v1:['p_partner','p_expected_email','p_new_email','p_reason','p_verified_request'],partners_paypal_history_v1:['p_partner'],partners_resolve_v1:['slug_input'],partners_claim_v1:['slug_input']};
const settle=async(fn)=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,10))}throw Error('UI did not reach expected state')};
let calls=[];
function createPage(n,opts={}){let signed=null;const user={id:id(n),email_confirmed_at:new Date().toISOString()};const d=new JSDOM(html,{url:opts.url||'https://fixture.example.test/partners/index.html',runScripts:'outside-only'});
const w=d.window;if(opts.verified)signed=user;if(opts.stored)w.localStorage.setItem('mg.partner.pendingReferral.v1',opts.stored);w.confirm=()=>true;w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};w.fixture={auth:{getSession:async()=>({data:{session:signed?{user:signed}:null}}),getUser:async()=>({data:{user:signed}}),signInWithPassword:async()=>{signed=user;return{}},signOut:async()=>{signed=null;return{}},signUp:async args=>{calls.push({name:'auth-signup',args:{returnUrl:args.options.emailRedirectTo}});if(opts.immediateSignup){signed=user;return{data:{session:{user:signed}}}}return{}}},rpc:async(name,args={})=>{calls.push({name,args});try{return{data:await as(signed?'authenticated':'anon',signed?n:null,async()=>{const a=endpoints[name];assert.ok(a,name);const rows=(await db.query('select public.'+name+'('+a.map((x,i)=>'$'+(i+1)).join(',')+') result',a.map(k=>args[k]))).rows;return rows[0].result})}}catch(error){return{error}}}};w.eval(bundle.outputFiles[0].text);return w}
const g=(w,x)=>w.document.getElementById(x);
const submit=(w,x)=>g(w,x).dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
async function login(w){g(w,'email').value='fixture@example.test';g(w,'password').value='fixture-password';submit(w,'login-form');await settle(()=>!g(w,'workspace').hidden&&g(w,'dash-status').textContent.includes('Macro Goal account'))}
const closed=createPage(5);await settle(()=>g(closed,'program').textContent.includes('closed'));await check('closed public UI prevents signup and shows no dashboards',async()=>{assert.equal(g(closed,'signup').hidden,true);assert.equal(g(closed,'workspace').hidden,true);g(closed,'lang').click();assert.match(g(closed,'program').textContent,/cerradas/)});closed.close();
await db.exec("insert into "+schema+".agreement_versions(version,terms_en,terms_es,rate,months,hold_days,minimum_payout) select 'v2','Fixture terms EN','Fixture terms ES',rate,months,hold_days,minimum_payout from "+schema+".control; update "+schema+".control set enrollment_open=true,attribution_open=true,terms_version='v2',terms_en='Fixture terms EN',terms_es='Fixture terms ES'");
const partnerUI=createPage(5);await settle(()=>g(partnerUI,'program').textContent.includes('open'));await login(partnerUI);
await check('affiliate form requires PayPal and hides admin from unprivileged user',async()=>{assert.equal(g(partnerUI,'admin-open').hidden,true);assert.equal(g(partnerUI,'apply-form').hidden,false);assert.equal(g(partnerUI,'application-card').hidden,false);assert.equal(g(partnerUI,'application-card').compareDocumentPosition(g(partnerUI,'metrics'))&4,4);assert.equal(g(partnerUI,'metrics').querySelectorAll('button.metric-info').length,9);assert.equal(g(partnerUI,'metrics').textContent.includes('NaN'),false);assert.equal(g(partnerUI,'metrics').textContent.includes('Not available'),false);assert.equal(g(partnerUI,'download-current-agreement'),null);assert.equal(g(partnerUI,'download-qr'),null);assert.match(g(partnerUI,'paypal-notice').textContent,/will not be processed/);g(partnerUI,'display-name').value='Fixture partner';g(partnerUI,'handle').value='@fixture';assert.equal(g(partnerUI,'accept-terms').checked,false);submit(partnerUI,'apply-form');assert.equal(calls.filter(x=>x.name==='partners_apply_v3').length,0);g(partnerUI,'accept-terms').checked=true;g(partnerUI,'lang').click();assert.equal(g(partnerUI,'accept-terms').checked,false);assert.match(g(partnerUI,'terms-content').textContent,/Fixture terms ES/);g(partnerUI,'lang').click();g(partnerUI,'accept-terms').checked=true;assert.equal(g(partnerUI,'apply-form').checkValidity(),false);g(partnerUI,'paypal').value='fixture@example.test';assert.equal(g(partnerUI,'apply-form').checkValidity(),true);submit(partnerUI,'apply-form');await settle(()=>g(partnerUI,'app-status').textContent==='Pending approval');assert.match(g(partnerUI,'application-detail').textContent,/within 24 hours/);assert.equal(g(partnerUI,'copy').hidden,true);assert.equal(calls.find(x=>x.name==='partners_apply_v3').args.p_accept,true);assert.equal(calls.find(x=>x.name==='partners_apply_v3').args.p_locale,'en');assert.equal(g(partnerUI,'partner-terms-footer').hidden,false);assert.equal(g(partnerUI,'application-card').hidden,true);assert.equal(g(partnerUI,'application-status-card').hidden,false)});
await check('pending applicant sees only 24-hour review in both languages; no automatic approval or date',async()=>{
 const detail=g(partnerUI,'application-detail');
 assert.equal(detail.textContent,'Your application is under review. A decision may be made at any time within 24 hours.');
 g(partnerUI,'lang').click();
 assert.equal(detail.textContent,'Tu solicitud está en revisión. Recibirás una decisión dentro de 24 horas.');
 g(partnerUI,'lang').click();
 assert.equal(g(partnerUI,'application-card').hidden,true);
 assert.equal(g(partnerUI,'application-status-card').hidden,false);
});
await check('each partner metric has a localized accessible info control; accepted terms are viewable without download',async()=>{
 const info=g(partnerUI,'metrics').querySelector('button.metric-info');assert.ok(info.getAttribute('aria-label').includes('Pending'));info.click();assert.equal(g(partnerUI,'info-dialog').open,true);assert.match(g(partnerUI,'info-content').textContent,/35-day/);g(partnerUI,'lang').click();assert.match(g(partnerUI,'info-content').textContent,/35 días/);g(partnerUI,'info-close').click();g(partnerUI,'lang').click();g(partnerUI,'view-accepted-agreement').click();await settle(()=>g(partnerUI,'agreement-dialog').open);assert.equal(g(partnerUI,'accepted-content').textContent,'Fixture terms EN');g(partnerUI,'agreement-close').click();
});
await check('metric info is a small inline circle, not a stacked block, with versioned CSS',async()=>{
 const w=partnerUI,doc=w.document;const css=doc.createElement('style');css.textContent=readFileSync(new URL('../public/partners/partners.css',import.meta.url),'utf8');doc.head.append(css);
 assert.equal(doc.querySelector('link[rel="stylesheet"]').getAttribute('href'),'./partners-v8-circle.css');
 for(const metric of doc.querySelectorAll('#metrics .metric')){const head=metric.querySelector('.metric-head'),info=head.querySelector('button.metric-info');assert.equal(head.firstElementChild.tagName,'LABEL');assert.equal(head.lastElementChild,info);assert.equal(w.getComputedStyle(head).display,'flex');assert.equal(w.getComputedStyle(head).justifyContent,'flex-start');const c=w.getComputedStyle(info);assert.equal(c.width,'18px');assert.equal(c.height,'18px');assert.equal(c.minHeight,'18px');assert.equal(c.padding,'0px');assert.equal(c.borderRadius,'50%');assert.equal(c.backgroundColor,'rgba(0, 0, 0, 0)')}
});
const adminUI=createPage(1);await settle(()=>g(adminUI,'program').textContent.includes('open'));await login(adminUI);g(adminUI,'admin-open').click();await settle(()=>g(adminUI,'applications-list').textContent.includes('Fixture partner'));
await check('admin retains pending deadline and review controls',async()=>{
 const text=g(adminUI,'applications-list').textContent;
 assert.match(text,/Approve/);assert.match(text,/Decline/);
 assert.match(text,/2026|2027/);
});
await check('admin can inspect immutable receipt',async()=>{const btn=[...g(adminUI,'applications-list').querySelectorAll('button')].find(x=>x.textContent==='Acceptance');assert.ok(btn);btn.click();await settle(()=>g(adminUI,'admin-agreement-proof').textContent.includes('v2'))});
await check('admin can review and approve from rendered table',async()=>{const btn=[...g(adminUI,'applications-list').querySelectorAll('button')].find(x=>x.textContent==='Approve');assert.ok(btn);btn.click();await settle(()=>g(adminUI,'applications-list').textContent.includes('Approved'));g(partnerUI,'retry').click();await settle(()=>!g(partnerUI,'copy').hidden);assert.ok(!g(partnerUI,'qr-box').hidden);assert.match(g(partnerUI,'link-text').textContent,/ref=[a-f0-9]{32}/);const png=await QRCode.toDataURL(g(partnerUI,'link-text').textContent);assert.match(png,/^data:image\/png;base64,/);});

const buyerUrl=g(partnerUI,'link-text').textContent;assert.equal(new URL(buyerUrl).origin,'https://macro-goal--partners.expo.app');
const slug=new URL(buyerUrl).searchParams.get('ref');
const c1=id(101),c2=id(102),c3=id(103),c4=id(104);
const click=(click,platform)=>as('anon',null,()=>rpc('partners_click_v1',`'${slug}','${click}','${platform}'`));
const claim=(owner,click,platform)=>as('authenticated',owner,()=>rpc('partners_claim_install_v1',`'${slug}','${click}','${platform}','${id(owner)}'`));
await check('share link opens dedicated download page, no customer web signup',async()=>{
 assert.equal(new URL(buyerUrl).pathname,'/partners/download.html');
 const html=readFileSync(new URL('../public/partners/download.html',import.meta.url),'utf8');
 const doc=new JSDOM(html).window.document;
 assert.equal(doc.querySelectorAll('input,form').length,0);
 assert.equal(doc.querySelector('#apple').href,'https://apps.apple.com/us/app/macro-goal/id6755788871');
 assert.equal(doc.querySelector('#google').href,'https://play.google.com/store/apps/details?id=com.robertojose.macrogoal');
 assert.equal(g(partnerUI,'claim'),null);
 await assert.rejects(as('authenticated',7,()=>rpc('partners_claim_v1',`'${slug}'`)));
});
await check('click is not an account or sale; zero observed transactions',async()=>{
 assert.equal(await click(c1,'APP_STORE'),true);
 assert.equal(await click(c1,'APP_STORE'),true);
 let dash=await as('authenticated',5,()=>rpc('partners_dashboard_v7'));
 assert.equal(dash.store_clicks.apple_store_clicks,1);
 assert.equal(dash.verified_referred_accounts,0);
 assert.equal(dash.paid_sales,0);
 assert.equal((await claim(7,c1,'PLAY_STORE')).status,'invalid');
 assert.equal((await claim(7,c1,'APP_STORE')).status,'ineligible'); // account existed before click
 await db.exec(`update auth.users set created_at=now() where id='${id(7)}'`);
 assert.equal((await claim(7,c1,'APP_STORE')).status,'claimed');
 assert.equal((await claim(7,c1,'APP_STORE')).status,'claimed');
 dash=await as('authenticated',5,()=>rpc('partners_dashboard_v7'));
 assert.equal(dash.verified_referred_accounts,1);
 assert.equal(dash.paid_sales,0);
 assert.equal((await as('authenticated',5,()=>rpc('partners_dashboard_v8'))).store_paid_accounts,0);
});
await check('exclusive claim by a new verified owner; prevent replay, self-referral, stale or unknown click',async()=>{
 await db.exec(`insert into auth.users(id,email_confirmed_at,created_at) values('${id(8)}',now(),now()),('${id(9)}',now(),now()),('${id(10)}',now(),now()),('${id(11)}',null,now())`);
 assert.equal((await claim(8,c1,'APP_STORE')).status,'ineligible');
 assert.equal((await claim(8,c4,'PLAY_STORE')).status,'invalid');
 assert.equal(await click(c2,'PLAY_STORE'),true);
 await db.exec(`update auth.users set created_at=now() where id='${id(8)}'`);
 assert.equal((await claim(11,c2,'PLAY_STORE')).status,'unverified');
 assert.equal((await claim(5,c2,'PLAY_STORE')).status,'ineligible');
 assert.equal((await as('authenticated',8,()=>rpc('partners_claim_install_v1',`'${slug}','${c2}','PLAY_STORE','${id(9)}'`))).status,'wrong_owner');
 assert.equal((await claim(8,c2,'PLAY_STORE')).status,'claimed');
 assert.equal((await claim(9,c2,'PLAY_STORE')).status,'ineligible');
 assert.equal(await click(c3,'APP_STORE'),true);
 await db.exec(`update ${schema}.link_clicks set clicked_at=now()-interval '8 days' where click_id='${c3}'`);
 assert.equal((await claim(9,c3,'APP_STORE')).status,'ineligible');
 await assert.rejects(as('anon',null,()=>rpc('partners_claim_install_v1',`'${slug}','${c2}','PLAY_STORE','${id(8)}'`)));
});
await check('closed gate and previously paid or already referred accounts never earn an attribution',async()=>{
 const c5=id(105),c6=id(106),c7=id(107);
 assert.equal(await click(c5,'PLAY_STORE'),true);
 await db.exec(`insert into public.referrals values ('${id(9)}')`);
 assert.equal((await claim(9,c5,'PLAY_STORE')).status,'ineligible');
 assert.equal(await click(c6,'APP_STORE'),true);
 await db.exec(`insert into public.affiliate_attributions values ('${id(10)}')`);
 assert.equal((await claim(10,c6,'APP_STORE')).status,'ineligible');
 assert.equal(await click(c7,'APP_STORE'),true);
 await db.exec(`update ${schema}.control set attribution_open=false`);
 assert.equal((await claim(7,c1,'APP_STORE')).status,'closed');
 assert.equal(await click(id(108),'APP_STORE'),false);
 await db.exec(`update ${schema}.control set attribution_open=true`);
});
await check('native signup gate mirrors active attribution, not enrollment',async()=>{
 assert.equal(await as('anon',null,()=>rpc('partners_install_enabled_v1')),true);
 await db.exec(`update ${schema}.control set attribution_open=false`);
 assert.equal(await as('anon',null,()=>rpc('partners_install_enabled_v1')),false);
 await db.exec(`update ${schema}.control set attribution_open=true`);
});
await check('recorded paid metrics use only exact positive production transactions, reject replay/refunds/trials/unknown accounts',async()=>{
 // Backdating a synthetic attribution allows deterministic initial/renewal fixtures.
 await db.exec(`update ${schema}.attributions set attributed_at=now()-interval '45 days' where customer_user_id='${id(7)}'`);
 const tx=async({owner=7,kind='INITIAL_PURCHASE',store='APP_STORE',env='PRODUCTION',period='NORMAL',amount=9.99,tid='initial-1',lineage='original-1',days=40,reason=null,rawOwner=owner,ent='Macrogoal Pro'}={})=>db.exec(`
 insert into public.revenuecat_events(app_user_id,environment,event_type,amount_usd,raw_event,store,purchased_at,period_type,entitlement_ids)
 values('${id(owner)}','${env}','${kind}',${amount},jsonb_build_object('event',jsonb_build_object('app_user_id','${id(rawOwner)}','environment','${env}','type','${kind}','store','${store}','transaction_id','${tid}','original_transaction_id','${lineage}','cancel_reason',${reason?"'"+reason+"'":"null"})),'${store}',date_trunc('day',now())-interval '${days} days','${period}',array['${ent}']);`);
 await tx();await tx(); // replay same real transaction
 await tx({kind:'RENEWAL',tid:'renewal-1',days:10});await tx({kind:'RENEWAL',tid:'renewal-1',days:10});
 await tx({kind:'RENEWAL',tid:'refunded',days:5});await tx({kind:'CANCELLATION',tid:'refunded',days:5,amount:-9.99,reason:'CUSTOMER_SUPPORT'});
 await tx({kind:'RENEWAL',tid:'trial',days:4,period:'TRIAL'});
 await tx({kind:'RENEWAL',tid:'sandbox',days:3,env:'SANDBOX'});
 await tx({kind:'RENEWAL',tid:'before-link',days:60});
 await tx({kind:'RENEWAL',tid:'anonymous',days:2,rawOwner:10});
 await tx({kind:'RENEWAL',tid:'different-lineage',lineage:'original-2',days:1});
 await tx({owner:10,tid:'unlinked',days:1});
 const m=await as('authenticated',5,()=>rpc('partners_dashboard_v8'));
 assert.equal(m.store_paid_accounts,1);assert.equal(m.store_paid_renewals,1);assert.equal(m.paid_sales,0);
 const admin=await as('authenticated',1,()=>rpc('partners_admin_v7'));
 assert.equal(admin.store_paid_accounts,1);assert.equal(admin.store_paid_renewals,1);
 await assert.rejects(as('authenticated',7,()=>rpc('partners_admin_v7')));
 await assert.rejects(as('authenticated',7,()=>q(`select ${schema}.confirmed_store_activity_v1('${id(5)}')`)));
 const other=await as('authenticated',8,()=>rpc('partners_dashboard_v8'));
 assert.equal(other.store_paid_accounts,0);
});
await check('affiliate signup remains available while customer signup is absent from download page',async()=>{
 const instant=createPage(6,{immediateSignup:true});await settle(()=>!g(instant,'signup').hidden);g(instant,'email').value='instant@example.test';g(instant,'password').value='fixture-password';g(instant,'signup').click();await settle(()=>!g(instant,'workspace').hidden&&g(instant,'dash-status').textContent.includes('Macro Goal account'));
 assert.equal(g(instant,'login-error').hidden,true);assert.equal(g(instant,'claim'),null);instant.close();
});
await db.exec("update "+schema+".control set reconciliation_live=true,payouts_open=true");await db.exec("insert into "+schema+".commission_entries(partner_user_id,attribution_customer_id,platform,transaction_id,original_transaction_id,kind,earned_at,amount_cents,settlement_reference,cash_received_at) values ('"+partner+"','"+id(7)+"','APP_STORE','fixture-transaction','fixture-original','initial',now()-interval '40 days',2700,'fixture-cleared',now()-interval '1 day')");
g(adminUI,'retry').click();await settle(()=>g(adminUI,'applications-list').textContent.includes('Fixture partner'));g(adminUI,'tab-pay').click();await settle(()=>g(adminUI,'payout-list').textContent.includes('$27.00'));
await check('rendered payout dialog requires confirmation and exact manual-payment acknowledgment',async()=>{const b=[...g(adminUI,'payout-list').querySelectorAll('button')].find(x=>x.textContent==='Prepare payout');b.click();await settle(()=>g(adminUI,'pay-dialog').open);assert.equal(g(adminUI,'pay-dialog').open,true);assert.equal(g(adminUI,'pay-form').checkValidity(),false);assert.match(g(adminUI,'pay-summary').textContent,/fixture@example.test.*\$27.00/);g(adminUI,'pay-cancel').click();const resume=[...g(adminUI,'payout-list').querySelectorAll('button')].find(x=>x.textContent==='Resume payout');assert.ok(resume);resume.click();assert.match(g(adminUI,'pay-summary').textContent,/\$27.00/);g(adminUI,'confirmation').value='FIXTUREPAY123';g(adminUI,'paid-confirm').checked=true;assert.equal(g(adminUI,'pay-form').checkValidity(),true);submit(adminUI,'pay-form');await settle(()=>g(adminUI,'admin-status').textContent==='Payment recorded.');g(adminUI,'tab-history').click();assert.match(g(adminUI,'admin-payments').textContent,/FIXTUREPAY123/);g(partnerUI,'retry').click();await settle(()=>g(partnerUI,'partner-payments').textContent.includes('FIXTUREPAY123'));assert.match(g(partnerUI,'partner-payments').textContent,/\$27.00/)});
await check('actual UI RPC never requests payment or sends funds',async()=>{const c=calls.filter(x=>x.name==='partners_record_intent_v4');const p=calls.filter(x=>x.name==='partners_prepare_payout_v3');assert.equal(c.length,1);assert.equal(p.length,1);assert.equal(p[0].args.p_expected_cents,2700);assert.equal(c[0].args.p_confirmation,'FIXTUREPAY123');assert.equal(p[0].args.p_partner,partner);assert.ok(c[0].args.p_intent)});
await check('paid ledger is atomically reflected in both views and exact repeat is idempotent', async()=>{
 const i=calls.find(x=>x.name==='partners_record_intent_v4').args.p_intent;
 const p=await as('authenticated',5,()=>rpc('partners_dashboard_v8'));
 const a=await as('authenticated',1,()=>rpc('partners_admin_v7'));
 assert.equal(p.available_cents,0);assert.equal(p.prepared_cents,0);assert.equal(p.paid_cents,2700);assert.equal(a.available_cents_total,0);assert.equal(a.prepared_cents_total,0);assert.equal(a.paid_cents_total,2700);
 const again=await as('authenticated',1,()=>rpc('partners_record_intent_v3',"'"+i+"','fixturepay123'"));
 assert.equal(again.recorded,true);assert.equal(again.amount_cents,2700);
 await assert.rejects(as('authenticated',1,()=>rpc('partners_record_intent_v3',"'"+i+"','DIFFERENTCONF'")));
 await assert.rejects(as('authenticated',5,()=>rpc('partners_record_intent_v3',"'"+i+"','FIXTUREPAY123'")));
 assert.equal((await q("select count(*)::int n from "+schema+".manual_payouts"))[0].n,1);
});
await check('prepared funds move from Available to Payment in progress, duplicate attempts cannot create another payment',async()=>{
 await db.exec("insert into "+schema+".commission_entries(partner_user_id,attribution_customer_id,platform,transaction_id,original_transaction_id,kind,earned_at,amount_cents,settlement_reference,cash_received_at) values ('"+partner+"','"+id(7)+"','APP_STORE','fixture-second','fixture-original','renewal',now()-interval '40 days',3000,'fixture-cleared-second',now()-interval '1 day')");
 const i=await as('authenticated',1,()=>rpc('partners_prepare_payout_v3',"'"+partner+"',3000,'fixture@example.test'"));
 assert.equal(i.amount_cents,3000);const b=await as('authenticated',5,()=>rpc('partners_dashboard_v8'));
 assert.equal(b.available_cents,0);assert.equal(b.prepared_cents,3000);assert.equal(b.paid_cents,2700);
 const again=await as('authenticated',1,()=>rpc('partners_prepare_payout_v3',"'"+partner+"',3000,'fixture@example.test'"));
 assert.equal(again.id,i.id);assert.equal(again.existing,true);
 await assert.rejects(as('authenticated',1,()=>rpc('partners_record_intent_v3',"'"+i.id+"','FIXTUREPAY123'")));
 assert.equal((await q("select count(*)::int n from "+schema+".manual_payouts"))[0].n,1);
 // Current protection has a recovery gap: already-sent transfer cannot be recorded after closing payout gate.
 await db.exec("update "+schema+".control set payouts_open=false");
 await assert.rejects(as('authenticated',1,()=>rpc('partners_record_intent_v3',"'"+i.id+"','FIXTUREPAY456'")));
 assert.equal((await q("select state from "+schema+".payout_intents where id='"+i.id+"'"))[0].state,'prepared');
 await assert.rejects(as('authenticated',1,()=>rpc('partners_record_intent_v4',"'"+i.id+"','FIXTUREPAY456',false")));
 const saved=await as('authenticated',1,()=>rpc('partners_record_intent_v4',"'"+i.id+"','FIXTUREPAY456',true"));assert.equal(saved.recorded,true);
 await db.exec("update "+schema+".control set payouts_open=true");
 const after=await as('authenticated',5,()=>rpc('partners_dashboard_v8'));assert.equal(after.paid_cents,5700);assert.equal(after.prepared_cents,0);assert.equal(after.available_cents,0);
});
await check('unsettled or less-than-35-day commissions never become available',async()=>{
 await db.exec("insert into "+schema+".commission_entries(partner_user_id,attribution_customer_id,platform,transaction_id,original_transaction_id,kind,earned_at,amount_cents,settlement_reference,cash_received_at) values ('"+partner+"','"+id(7)+"','APP_STORE','fixture-young','fixture-original','renewal',now()-interval '10 days',5000,'fixture-young-cleared',now()-interval '1 day'),('"+partner+"','"+id(7)+"','APP_STORE','fixture-unsettled','fixture-original','renewal',now()-interval '40 days',2500,null,null)");
 const b=await as('authenticated',5,()=>rpc('partners_dashboard_v8'));assert.equal(b.pending_cents,7500);assert.equal(b.available_cents,0);
 await assert.rejects(as('authenticated',1,()=>rpc('partners_prepare_payout_v3',"'"+partner+"',7500,'fixture@example.test'")));
});
await check('cancel prepared payout only after not-sent attestation; funds return and cancelled intent cannot record',async()=>{
 await db.exec("insert into "+schema+".commission_entries(partner_user_id,attribution_customer_id,platform,transaction_id,original_transaction_id,kind,earned_at,amount_cents,settlement_reference,cash_received_at) values ('"+partner+"','"+id(7)+"','APP_STORE','fixture-cancel','fixture-original','renewal',now()-interval '40 days',4000,'fixture-cancel-cleared',now()-interval '1 day')");
 g(adminUI,'retry').click();await settle(()=>g(adminUI,'applications-list').textContent.includes('Fixture partner'));g(adminUI,'tab-pay').click();await settle(()=>g(adminUI,'payout-list').textContent.includes('$40.00'));
 const prep=[...g(adminUI,'payout-list').querySelectorAll('button')].find(x=>x.textContent==='Prepare payout');prep.click();await settle(()=>g(adminUI,'pay-dialog').open);g(adminUI,'pay-cancel').click();
 const i=calls.filter(x=>x.name==='partners_prepare_payout_v3').at(-1).args.p_partner;assert.equal(i,partner);
 const intent=(await q("select id from "+schema+".payout_intents where partner_user_id='"+partner+"' and state='prepared'"))[0].id;
 await assert.rejects(as('authenticated',1,()=>rpc('partners_correct_paypal_v1',"'"+partner+"','fixture@example.test','new-pay@example.test','Verified request',true")));
 await assert.rejects(as('authenticated',5,()=>rpc('partners_cancel_intent_v1',"'"+intent+"',true,'Not sent'")));
 await assert.rejects(as('authenticated',1,()=>rpc('partners_cancel_intent_v1',"'"+intent+"',false,'Not sent'")));
 const cancel=[...g(adminUI,'payout-list').querySelectorAll('button')].find(x=>x.textContent==='Cancel prepared payout');assert.ok(cancel);cancel.click();assert.equal(g(adminUI,'cancel-intent-dialog').open,true);
 g(adminUI,'cancel-intent-reason').value='Verified no transfer';assert.equal(g(adminUI,'cancel-intent-form').checkValidity(),false);g(adminUI,'not-sent').checked=true;submit(adminUI,'cancel-intent-form');await settle(()=>g(adminUI,'admin-status').textContent.includes('Preparation cancelled'));
 const b=await as('authenticated',5,()=>rpc('partners_dashboard_v8'));assert.equal(b.available_cents,4000);assert.equal(b.prepared_cents,0);assert.equal(b.paid_cents,5700);
 assert.equal((await q("select state from "+schema+".payout_intents where id='"+intent+"'"))[0].state,'cancelled');
 await assert.rejects(as('authenticated',1,()=>rpc('partners_record_intent_v4',"'"+intent+"','NOT-A-PAYMENT',true")));
 await assert.rejects(as('authenticated',1,()=>rpc('partners_record_intent_v3',"'"+intent+"','NOT-A-PAYMENT'")));
 const again=await as('authenticated',1,()=>rpc('partners_cancel_intent_v1',"'"+intent+"',true,'Verified no transfer'"));assert.equal(again.existing,true);
});
await check('admin edits verified future PayPal, audit retained; old payments unchanged and non-admin denied',async()=>{
 g(adminUI,'tab-apps').click();const edit=[...g(adminUI,'applications-list').querySelectorAll('button')].find(x=>x.textContent==='Edit PayPal');assert.ok(edit);edit.click();await settle(()=>g(adminUI,'paypal-history').textContent.includes('No PayPal changes recorded'));
 assert.equal(g(adminUI,'payee-email').value,'fixture@example.test');g(adminUI,'payee-email').value='new-pay@example.test';g(adminUI,'payee-reason').value='Verified request';assert.equal(g(adminUI,'payee-form').checkValidity(),false);
 await assert.rejects(as('authenticated',5,()=>rpc('partners_correct_paypal_v1',"'"+partner+"','fixture@example.test','other@example.test','Verified request',true")));
 await assert.rejects(as('authenticated',5,()=>rpc('partners_paypal_history_v1',"'"+partner+"'")));
 g(adminUI,'payee-verified').checked=true;submit(adminUI,'payee-form');await settle(()=>g(adminUI,'admin-status').textContent==='PayPal updated for future payments.');
 const b=await as('authenticated',5,()=>rpc('partners_dashboard_v8'));assert.equal(b.paypal_email,'new-pay@example.test');assert.equal(b.paid_cents,5700);
 const rows=await as('authenticated',1,()=>rpc('partners_paypal_history_v1',"'"+partner+"'"));assert.equal(rows.length,1);assert.equal(rows[0].old_email,'fixture@example.test');assert.equal(rows[0].new_email,'new-pay@example.test');
 const paid=await q("select distinct paypal_email from "+schema+".manual_payouts");assert.deepEqual(paid.map(x=>x.paypal_email),['fixture@example.test']);
 await assert.rejects(as('authenticated',1,()=>rpc('partners_correct_paypal_v1',"'"+partner+"','fixture@example.test','wrong@example.test','stale expected',true")));
 await assert.rejects(as('authenticated',1,()=>rpc('partners_prepare_payout_v3',"'"+partner+"',4000,'fixture@example.test'")));
 const again=await as('authenticated',1,()=>rpc('partners_prepare_payout_v3',"'"+partner+"',4000,'new-pay@example.test'"));assert.equal(again.paypal_email,'new-pay@example.test');
 await as('authenticated',1,()=>rpc('partners_cancel_intent_v1',"'"+again.id+"',true,'No transfer verification fixture'"));
});
await check('material terms revision blocks old links and shows affirmative reacceptance without erasing old receipt',async()=>{
 const beforeLink=g(partnerUI,'link-text').textContent;
 await db.exec("insert into "+schema+".agreement_versions(version,terms_en,terms_es,rate,months,hold_days,minimum_payout) select 'v3','Revised EN','Revised ES',rate,months,hold_days,minimum_payout from "+schema+".control; update "+schema+".control set terms_version='v3',terms_en='Revised EN',terms_es='Revised ES'");
 g(partnerUI,'retry').click();await settle(()=>!g(partnerUI,'reaccept-card').hidden);assert.equal(g(partnerUI,'link-card').hidden,true);assert.equal(g(partnerUI,'reaccept-check').checked,false);assert.match(g(partnerUI,'reaccept-content').textContent,/Revised EN/);
 assert.equal(await as('anon',null,()=>rpc('partners_resolve_v1',"'"+new URL(beforeLink).searchParams.get('ref')+"'")),false);
 g(partnerUI,'reaccept-check').checked=true;submit(partnerUI,'reaccept-form');await settle(()=>g(partnerUI,'reaccept-card').hidden&&!g(partnerUI,'link-card').hidden);assert.equal(g(partnerUI,'link-text').textContent,beforeLink);assert.equal((await q("select count(*)::int n from "+schema+".agreement_receipts where user_id='"+partner+"'"))[0].n,2);
});
await check('admin revokes via confirmation form and affiliate sees disabled link',async()=>{
 g(adminUI,'tab-apps').click();const b=[...g(adminUI,'applications-list').querySelectorAll('button')].find(x=>x.textContent==='Revoke affiliate');assert.ok(b);b.click();assert.equal(g(adminUI,'revoke-dialog').open,true);assert.equal(g(adminUI,'revoke-form').checkValidity(),false);g(adminUI,'revoke-reason').value='Synthetic policy test';submit(adminUI,'revoke-form');await settle(()=>g(adminUI,'applications-list').textContent.includes('Revoked'));g(partnerUI,'retry').click();await settle(()=>g(partnerUI,'application-detail').textContent.includes('terminated'));assert.equal(g(partnerUI,'copy').hidden,true);assert.match(g(partnerUI,'partner-payments').textContent,/FIXTUREPAY123/);assert.equal(calls.filter(x=>x.name==='partners_revoke_v1').length,1)
});
partnerUI.close();adminUI.close();console.log(passed+' rendered DOM integration tests passed (synthetic auth + real SQL fixtures; no production requests)');
}finally{await db.close()}

