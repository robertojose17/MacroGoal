const assert=require('node:assert/strict'),fs=require('node:fs');
const ts=require(process.env.TYPESCRIPT_PATH||'typescript');
const paths=['contexts/NotificationContext.native.tsx','app/_layout.tsx','hooks/useFirstAppNotificationPrompt.ts','hooks/useOneSignalTags.ts','utils/oneSignalReady.ts'];
const files=process.env.ON_SIGNAL_CANDIDATE?JSON.parse(process.env.ON_SIGNAL_CANDIDATE):Object.fromEntries(paths.map(p=>[p,fs.readFileSync(p,'utf8')]));
function compile(s){return ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;}
for(const [file,source] of Object.entries(files)){const out=ts.transpileModule(source,{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});assert.deepEqual(out.diagnostics,[]);}
const helper=files['utils/oneSignalReady.ts'].match(/export function createOneSignalReadiness[\s\S]*?\n}\nexport const/)[0].replace(/export const$/,'').replace('export function','function');const getGate=new Function(compile(helper)+'\nreturn createOneSignalReadiness;')();
const root=files['app/_layout.tsx'].split('  // ─── OneSignal notification click handler')[1].split('  // ─── Deep link handler')[0];const rootEffect=root.slice(root.indexOf('  useEffect('));
const provider=files['contexts/NotificationContext.native.tsx'];const authEffect=provider.split('  // Link/unlink OneSignal to Supabase user ID on auth state changes')[1].split('  const requestPermission')[0];
const fgSource=provider.slice(provider.indexOf('const foregroundHandler'),provider.indexOf('os.OneSignal.Notifications.addEventListener("foregroundWillDisplay"'));
function run(s,bindings){return new Function(...Object.keys(bindings),compile(s))(...Object.values(bindings));}
const tick=()=>new Promise(r=>setTimeout(r,0));
(async()=>{
 let release,events=[],handlers={};const barrier=new Promise(r=>release=r);const native={OneSignal:{initialize:()=>events.push('initialize'),Notifications:{getPermissionAsync:async()=>{if(!events.includes('ready')){await barrier;events.push('ready');}return false;},addEventListener:(n,f)=>{handlers[n]=f;events.push('add:'+n)},removeEventListener:(n,f)=>{assert.equal(handlers[n],f);delete handlers[n];events.push('remove:'+n)}},login:id=>events.push('login:'+id),logout:()=>events.push('logout'),User:{addEmail:e=>events.push('email:'+e),pushSubscription:{optIn:()=>events.push('optIn')}}}};
 const getOneSignalReady=getGate(()=>native,'valid-app');
 let cleanupRoot,cleanupAuth,callback,pending=[],navigation=[];
 const common={Platform:{OS:'android'},isExpoGo:false,isWeb:false,getOneSignalReady,parseFoodReminderDelivery:x=>x?.action==='food' ? x:null,setPendingFoodReminder:x=>pending.push(x),mayOpenTabs:()=>true,activeOwner:{current:'b'},gateRef:{current:{}},router:{push:x=>navigation.push(x)},toLocalDateString:()=> '2026-12-26',pathRef:{current:'/'},setHasPermission:x=>events.push('perm:'+x),supabase:{auth:{onAuthStateChange:fn=>{callback=fn;return {data:{subscription:{unsubscribe:()=>events.push('unsub')}}}}}}};
 run(rootEffect,{...common,useEffect:fn=>cleanupRoot=fn()});cleanupRoot();
 run(rootEffect,{...common,useEffect:fn=>cleanupRoot=fn()});run(authEffect,{...common,useEffect:fn=>cleanupAuth=fn()});
 callback('INITIAL_SESSION',{user:{id:'a',email:'a@invalid.example'}});callback('SIGNED_IN',{user:{id:'b',email:'b@invalid.example'}});
 await Promise.resolve();assert.deepEqual(events,['initialize']);release();await tick();assert.deepEqual(events,['initialize','ready','add:click','add:foregroundWillDisplay','login:b','email:b@invalid.example','perm:false']);
 handlers.click({notification:{additionalData:{screen:'dashboard'}}});assert.deepEqual(navigation,['/(tabs)/dashboard']);
 handlers.click({notification:{additionalData:{action:'food',recipientOwner:'b'}}});assert.equal(pending.length,1);
 // Recreate exact SDK 5.5.14 EventManager default-display semantics after all
 // synchronous handlers. Provider must never manually display ahead of the root.
 const eventState=[];const providerForeground=run(fgSource+'\nreturn foregroundHandler;',{live:true,setLastNotification:x=>eventState.push(x)});
 for(const order of [[providerForeground,handlers.foregroundWillDisplay],[handlers.foregroundWillDisplay,providerForeground]]){
   for(const [payload,expected] of [[{action:'food',recipientOwner:'wrong',localDate:'2026-12-26'},0],[{action:'food',recipientOwner:'b',localDate:'2026-12-26'},0],[{screen:'dashboard'},1]]){
     let shown=0,prevented=false;
     const notification={title:'Test',additionalData:payload,display:()=>shown++};
     const evt={getNotification:()=>notification,preventDefault:()=>{prevented=true;}};
     for(const fn of order)fn(evt);
     assert.equal(shown,0,'provider manually displays before all listeners');
     if(!prevented)notification.display();
     assert.equal(shown,expected,'SDK default suppression');
   }
 }
 cleanupRoot();cleanupAuth();assert.deepEqual(events.slice(-3),['remove:click','remove:foregroundWillDisplay','unsub']);
 let failed=0;const broken=getGate(()=>({OneSignal:{initialize:()=>failed++,Notifications:{getPermissionAsync:async()=>{throw Error('unavailable')}}}}),'valid-app');assert.equal(await broken(),null);assert.equal(await broken(),null);assert.equal(failed,1);
 assert.equal(await getGate(()=>null,'valid-app')(),null);
 assert.equal(await getGate(()=>({OneSignal:{initialize:()=>{},Notifications:{getPermissionAsync:async()=>undefined}}}),'valid-app')(),null);
 const prompt=files['hooks/useFirstAppNotificationPrompt.ts'];assert.match(prompt,/const os=await getOneSignalReady\(\);\s*if\(!os\|\|!isCurrent\(\)\)return;[\s\S]*await promptFirstAppNotifications\(/);
 assert.match(prompt,/requestPermission\(false\)/);assert.match(prompt,/if \(firstMealPromptShowing \|\| !eligible \|\| loading/);
 for(const path of paths.filter(x=>x!=='utils/oneSignalReady.ts'))assert.doesNotMatch(files[path],/require\(['"]react-native-onesignal['"]\)/);
 console.log('OneSignal candidate integration passed: all five transpile; startup barrier; cancelled mount; stale identity; denied permission; exact dashboard and food routing; default display vs prevention in both listener orders; cleanup; fail closed; first prompt gate and no bypass.');
})().catch(e=>{console.error(e);process.exitCode=1;});