const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');

function code(path, imports={}) {
  const out={};
  const js=ts.transpileModule(fs.readFileSync(path,'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,esModuleInterop:true}
  }).outputText;
  new Function('require','exports',js)(key=>{
    if (!(key in imports)) throw Error('Unknown fixture dependency: '+key);
    return imports[key];
  },out);
  return out;
}
const access=code('features/communityPrivacyV2/ownerProfileAccess.ts');
const entry=code('features/onboarding/entryGate.ts');
const deadline=code('utils/authEntryDeadline.ts');
const activation=(status,mode,actorId='owner-a',scopeKey='a')=>({status,mode,actorId,scopeKey,rollout:'general'});
const reader=(status,userId='owner-a',sessionKey='session-a',active=true)=>({active,auth:{status,session:status==='ready'?{userId,sessionKey}:null}});
const tick=()=>new Promise(r=>setImmediate(r));
const defer=()=>{let release;const task=new Promise(r=>release=r);return {task,release}};
const session=(id)=>({user:{id,is_anonymous:false},access_token:'token-'+id});

test('community admission is not inferred from onboarding or an unverified reader',()=>{
 const key=access.ownerProfileCommunityKey, owner='owner-a';
 for(const status of ['pending','error','signed_out']) assert.equal(key(owner,activation(status,null),reader('ready'),true),null);
 for(const status of ['loading','error','signed_out']) assert.equal(key(owner,activation('ready','protected'),reader(status),true),null);
 assert.equal(key(owner,activation('ready','protected','another'),reader('ready'),true),null);
 assert.equal(key(owner,activation('ready','protected'),reader('ready','another'),true),null);
 assert.equal(key(owner,activation('ready','protected'),reader('ready','owner-a','session-a',false),true),null);
 assert.equal(key(owner,activation('ready','protected'),reader('ready'),false),null);
 assert.equal(key(owner,activation('ready','protected'),reader('ready'),true),'a:session-a');
 assert.equal(key(owner,activation('ready','protected'),reader('ready','owner-a','session-b'),true),'a:session-b');
});

test('owner reads pin each query to its independently verified credential and discard stale responses',async()=>{
 const pending=defer(), abort=new AbortController(), seen=[];
 let auth=session('owner-a');
 const api=code('features/onboarding/ownerProfileReads.ts',{
   '@/utils/authEntryDeadline':deadline,
   '@/lib/supabase/client':{supabase:{auth:{getSession:async()=>({data:{session:auth}}),getUser:async token=>{
     seen.push(token);
     return {data:{user:{id:token.slice(6),is_anonymous:false}}};
   }}}},
 });
 const query={setHeader(k,v){seen.push([k,v]);return this},abortSignal(s){seen.push(s);return pending.task}};
 const result=api.withOwnerProfileReads('owner-a',abort.signal,()=>true,scope=>scope.request(query));
 await tick();
 assert.deepEqual(seen,['token-owner-a',['Authorization','Bearer token-owner-a'],abort.signal]);
 auth=session('owner-b'); abort.abort(); pending.release({data:'stale A'});
 await assert.rejects(result,/unavailable/);
 await assert.rejects(api.withOwnerProfileReads('owner-a',new AbortController().signal,()=>true,()=>assert.fail('queried old actor')),/unavailable/);
});

function mountProfile(platform, testState) {
 let cells=[],pendingEffects=[],position=0,dirty=false,ownerKey=null;
 const same=(x,y)=>!!x&&!!y&&x.length===y.length&&x.every((v,i)=>Object.is(v,y[i]));
 const React={
   createElement:(type,props,...children)=>({type,props:props??{},children}),
   useContext:()=>testState.gate,
   useRef(initial) {const i=position++;return cells[i]??=( {current:initial} );},
   useState(initial) {
     const i=position++;
     if (!cells[i]) cells[i]={value: typeof initial==='function'?initial():initial};
     const cell=cells[i];
     return [cell.value, value=>{const next=typeof value==='function'?value(cell.value):value;if(!Object.is(cell.value,next)){cell.value=next;dirty=true;}}];
   },
   useMemo(create,deps) {const i=position++,old=cells[i];if(old&&same(old.deps,deps))return old.value;const value=create();cells[i]={deps,value};return value;},
   useCallback(create,deps){return React.useMemo(()=>create,deps);},
   useLayoutEffect(effect,deps) {
     const i=position++,prev=cells[i];
     if(prev&&same(prev.deps,deps))return;
     const next={deps,cleanup:null};cells[i]=next;
     pendingEffects.push(()=>{prev?.cleanup?.();next.cleanup=effect();});
   },
 };
 const rn=new Proxy({StyleSheet:{create:x=>x,absoluteFillObject:{}},Platform:{OS:platform},Alert:{alert(){}}},{get:(o,k)=>o[k]??k});
 const supabase={
   auth:{
     onAuthStateChange(cb){testState.authCallbacks.add(cb);return {data:{subscription:{unsubscribe(){testState.authCallbacks.delete(cb)}}}};},
     getSession:async()=>({data:{session:session(testState.gate.owner)}}),
     getUser:async token=>({data:{user:{id:token.slice(6),is_anonymous:false,user_metadata:{},created_at:'2026-11-20'}}}),
   },
   from(table) {
     const query={table,filters:{},headers:{},select(fields,options){this.fields=fields;this.options=options;return this},
       eq(k,v){this.filters[k]=v;return this},gte(){return this},lte(){return this},in(){return this},limit(){return this},order(){return this},
       maybeSingle(){return this},setHeader(k,v){this.headers[k]=v;return this},abortSignal(signal){this.signal=signal;return this},
       then(onOk,onErr){testState.queries.push(this);return Promise.resolve(testState.answer(this)).then(onOk,onErr)}
     };
     return query;
   }
 };
 const personal=code('features/onboarding/ownerProfileReads.ts',{'@/lib/supabase/client':{supabase},'@/utils/authEntryDeadline':deadline});
 const Profile=code(`app/(tabs)/profile${platform==='web'?'':'.'+platform}.tsx`,{
   react:React,'react-native':rn,'react-i18next':{useTranslation:()=>({t:k=>k})},
   'expo-router':{useRouter:()=>({push:x=>testState.routes.push(x)}),useFocusEffect:fn=>React.useLayoutEffect(()=>testState.focused?fn():undefined,[fn,testState.focused])},
   '@react-navigation/native':{useIsFocused:()=>testState.focused},
   'expo-image-picker':{},'expo-file-system/legacy':{},'react-native-safe-area-context':{SafeAreaView:'SafeAreaView'},
   '@/features/onboarding/entryContext':{OnboardingEntry:{}},'@/features/onboarding/entryGate':entry,'@/features/onboarding/ownerProfileReads':personal,
   '@/features/communityPrivacyV2/ownerProfileAccess':access,
   '@/features/communityPrivacyV2/communityPrivacyRollout':{
     useCommunityPrivacyRollout:()=>testState.activation,getCommunityPrivacyActivation:()=>testState.activation,revalidateCommunityPrivacyOwner(){},
     async withCommunityPrivacyScope(work,key){
       assert.equal(key,testState.activation.scopeKey);
       const scope={activation:testState.activation,signal:new AbortController().signal,
         assertActor(id){assert.equal(id,testState.activation.actorId);},
         async request(query){return await query;}
       };
       return work(scope);
     },
   },
   '@/features/communityPrivacyV2Compatibility/ProtectedReaderBoundary':{useProtectedReaderSnapshot:()=>testState.reader},
   '@/features/communityPrivacyV2/ConfiguredFollowerActions':{ConfiguredFollowerActions:'ConfiguredFollowerActions'},
   '@/features/communityPrivacyV2Compatibility/configuredRemainingReads':{remainingCommunityReads:{connections:async()=>[]}},
   '@/lib/localization':{getAppLocale:()=> 'en-US'},
   '@/utils/activeGoal':{acceptedGoalSnapshot:row=>row},'@/styles/commonStyles':{colors:{},spacing:{},borderRadius:{},typography:{}},
   '@/hooks/useColorScheme':{useColorScheme:()=> 'light'},'@/components/IconSymbol':{IconSymbol:'IconSymbol'},
   '@/lib/supabase/client':{supabase},'@/hooks/usePremium':{usePremium:()=>({})},'@/components/ProgressCircle':'ProgressCircle',
   '@/utils/dateUtils':{toLocalDateString:d=>d.toISOString().slice(0,10)},
   '@/utils/profileNutritionTotals':{profileNutritionAverage:()=>({calories:126,protein:4,carbs:5,fats:6,fiber:7}),profileNutritionByDate:()=>({})},
   '@/components/CalendarDateRangePicker':'CalendarDateRangePicker','@/utils/consistencyMath':{calcDailyScore:()=>1},
   '@/components/social/FeedPostCard':'FeedPostCard','@/utils/socialApi':{},
 }).default;
 return function render(){
   let tree, limit=15;
   do {
     if (!limit--) throw Error('Component did not settle');
     dirty=false;position=0;pendingEffects=[];
     const route=Profile(), key=route?.props.key??null;
     if(key!==ownerKey){for(const cell of cells)cell?.cleanup?.();cells=[];ownerKey=key;}
     tree=route?route.type(route.props):null;
     for(const effect of pendingEffects)effect();
   } while(dirty);
   return tree;
 };
}
const flatten=(n)=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...n.children.flatMap(flatten)]:[n];
const contains=(tree,value)=>flatten(tree).some(item=>item===value);
const asNodes=(tree,type)=>flatten(tree).filter(item=>typeof item==='object'&&item?.type===type);
const basicState=()=>({gate:{owner:'owner-a',gate:{owner:'owner-a',state:'verified'}},focused:true,
 activation:activation('pending',null),reader:reader('loading'),authCallbacks:new Set,queries:[],routes:[],
 answer(q){
   if(q.table==='users')return {data:{id:q.filters.id,username:q.filters.id+'-username'}};
   if(q.table==='goals')return {data:{user_id:q.filters.user_id,is_active:true,daily_calories:1500,protein_g:150}};
   if(q.table==='social_posts')return {count:1,data:[{id:'post-a',user_id:q.filters.user_id}]};
   if(q.table==='user_xp')return {data:{user_id:q.filters.user_id,current_streak:7,longest_streak:9}};
   return {data:[]};
 },
});
for(const platform of ['ios','android','web']) test(`${platform} Profile tab keeps normal owner controls through rollout/reader pending and failure`,async()=>{
 const state=basicState(),render=mountProfile(platform,state);
 const first=render();
 const gear=asNodes(first,'TouchableOpacity').find(e=>e.props.accessibilityLabel==='localization.profileUi.settings');
 assert.ok(gear,'normal settings gear existed before network reads completed');gear.props.onPress();
 assert.deepEqual(state.routes,['/settings']);
 assert.ok(contains(first,'localization.profileUi.score'));
 assert.ok(flatten(first).some(item=>item?.props?.label==='localization.profileUi.protein'));
 assert.ok(!contains(first,'Your account'));
 await tick();
 assert.ok(contains(render(),'owner-a-username'));
 assert.ok(asNodes(render(),'ProgressCircle').some(e=>e.props.current===126&&e.props.target===1500));
 assert.ok(state.queries.filter(q=>['users','goals','meals','user_xp'].includes(q.table)).every(q=>q.headers.Authorization==='Bearer token-owner-a'));
 assert.equal(state.queries.some(q=>q.table.startsWith('social_')),false);
 state.activation=activation('error',null);
 assert.ok(contains(render(),'owner-a-username'));
 state.activation=activation('ready','protected');
 state.reader=reader('error');
 assert.ok(contains(render(),'owner-a-username'));
 assert.equal(state.queries.some(q=>q.table.startsWith('social_')),false);
 state.reader=reader('ready');
 render();await tick();
 assert.equal(asNodes(render(),'FeedPostCard').length,1);
 state.reader=reader('error');
 assert.equal(asNodes(render(),'FeedPostCard').length,0);
 assert.ok(contains(render(),'owner-a-username'));
 for(const cb of state.authCallbacks)cb('SIGNED_OUT',null);
 assert.equal(render(),null);
});
test('the actual keyed Profile tab never displays a delayed prior owner row',async()=>{
 const state=basicState(),render=mountProfile('ios',state),delay=defer(),defaultAnswer=state.answer;
 state.answer=q=>q.table==='users'&&q.filters.id==='owner-a'?delay.task:defaultAnswer(q);
 render();await tick();
 const query=state.queries.find(q=>q.table==='users');
 assert.ok(query&&!query.signal.aborted);
 state.gate={owner:'owner-b',gate:{owner:'owner-b',state:'verified'}};
 render();await tick();
 assert.ok(query.signal.aborted);
 delay.release({data:{id:'owner-a',username:'old-owner-secret'}});
 await tick();
 assert.ok(contains(render(),'owner-b-username'));assert.ok(!contains(render(),'old-owner-secret'));
});

test('a late social fetch from a retired reader session cannot repopulate Profile',async()=>{
 const state=basicState(),render=mountProfile('ios',state),old=defer(),answer=state.answer;
 let feeds=0;
 state.answer=q=>q.table==='social_posts'&&!q.options
   ? (++feeds===1?old.task:{data:[{id:'fresh-post',user_id:q.filters.user_id}]})
   : answer(q);
 state.activation=activation('ready','protected');state.reader=reader('ready');
 render();await tick();assert.equal(feeds,1);
 state.focused=false;render();
 state.focused=true;state.reader=reader('ready','owner-a','fresh-session');
 render();await tick();
 assert.equal(feeds,2);
 old.release({data:[{id:'private-old-epoch',user_id:'owner-a'}]});await tick();
 assert.deepEqual(asNodes(render(),'FeedPostCard').map(e=>e.props.post.id),['fresh-post']);
 assert.ok(contains(render(),'owner-a-username'));
});
