const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
const root=path.resolve(__dirname,'..');
function load(p){const filename=path.join(root,p),m=new Module(filename,module);m.filename=filename;m.paths=module.paths;m.require=id=>id.startsWith('.')?load(path.relative(root,path.resolve(path.dirname(filename),id)+(path.extname(id)?'':'.ts'))):require(id);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);return m.exports;}
const {deriveDashboardJourney:derive,parseDashboardJourney:parse}=load('release-candidates/tdee-adaptive-review/dashboardJourney.ts');
const base={journeyStartDate:'2026-10-01',today:'2026-11-17',goalWeightKg:70};
const rows=Array.from({length:9},(_,i)=>({date:`2026-11-${String(1+i*2).padStart(2,'0')}`,weight:80-i*.2}));
test('missing saved start is not inferred and current may be older than 30 days',()=>{const d=derive({...base,checkIns:[{date:'2026-09-30',weight:90},{date:'2026-10-02',weight:85}]});assert.equal(d.startWeightKg,null);assert.equal(d.currentWeightKg,85);assert.equal(d.currentWeightDate,'2026-10-02');assert.equal(d.trend.status,'insufficient');});
test('explicit profile start is not replaced by a check-in on the starting date',()=>{const d=derive({...base,startingWeightKg:90,checkIns:[{date:'2026-09-30',weight:90},{date:'2026-10-01',weight:88},...rows]});assert.equal(d.startWeightKg,90);assert.equal(d.currentWeightKg,78.4);assert.equal(d.points[0].date,'2026-10-01');assert.deepEqual(parse(d),d);});
test('robust trend uses at least 14 days, kg/week with direction',()=>{const d=derive({...base,checkIns:rows});assert.equal(d.trend.status,'estimated');assert.ok(Math.abs(d.trend.kgPerWeek+.7)<1e-10);assert.equal(d.trend.count,9);});
test('short-span or sparse records never fabricate pace',()=>{for(const checkIns of [rows.slice(0,3),rows.slice(3),rows.map((r,i)=>({...r,date:`2026-11-${String(i+9).padStart(2,'0')}`}))]){assert.equal(derive({...base,checkIns}).trend.kgPerWeek,null);}});
test('future, malformed, zero and negative check-ins are excluded',()=>{const d=derive({...base,checkIns:[{date:'2026-02-30',weight:80},{date:'2026-11-18',weight:60},{date:'2026-11-17',weight:0},{date:'2026-11-16',weight:-1}]});assert.equal(d.currentWeightKg,null);assert.deepEqual(d.points,[]);});
test('conflicting same-day values fail closed instead of choosing row order',()=>{const a=[{date:'2026-10-01',weight:80},{date:'2026-10-01',weight:90},{date:'2026-10-01',weight:80}];for(const checkIns of [a,[...a].reverse()])assert.equal(derive({...base,checkIns}).startWeightKg,null);});
test('trend unavailable when most recent weight is stale; current stays visible',()=>{const d=derive({...base,today:'2026-11-25',checkIns:rows});assert.equal(d.currentWeightKg,78.4);assert.equal(d.trend.status,'insufficient');});
test('parser rejects unsupported, malformed, nonfinite and false estimated results',()=>{const d=derive({...base,checkIns:rows});for(const v of [null,{}, {...d,version:'other'}, {...d,currentWeightKg:Infinity},{...d,trend:{...d.trend,count:2}},{...d,points:[{date:'invalid',kg:80}]}])assert.equal(parse(v),null);});
test('one outlier does not turn an otherwise consistent trend into plateau',()=>{const d=derive({...base,checkIns:rows.map((r,i)=>i===4?{...r,weight:83}:r)});assert.ok(Math.abs(d.trend.kgPerWeek+.7)<1e-10);});
test('restored dashboard card keeps chart, progress, ETA without duplicate speed with no invented values',()=>{const s=fs.readFileSync(path.join(root,'components/GoalWeightCard.tsx'),'utf8');for(const token of ['WeightProgressMiniChart','styles.progressSection','styles.estSection','goalWeightCard.estArrival'])assert.ok(s.includes(token),token);assert.ok(!s.includes('maintenanceCalories: 2000'));assert.ok(!s.includes('propCurrent ??'));assert.doesNotMatch(s,/DashboardStatInfo|Saved starting point:|conditional estimate/);});
test('full ProgressCard retains four cards, chart, carousel, and tooltips',()=>{const s=fs.readFileSync(path.join(root,'components/ProgressCard.tsx'),'utf8');for(const token of ['statProgress','statMomentum','statTimeline','statTarget','<Svg','pagingEnabled','<Modal'])assert.ok(s.includes(token));});
test('new observations contain no duplicate weight entry and burn is secondary',()=>{const s=fs.readFileSync(path.join(root,'components/ObservedActivityCard.tsx'),'utf8');assert.ok(s.indexOf('Weight trend')<s.indexOf('Daily Burn'));assert.doesNotMatch(s,/router\.push|check-in-form/);assert.match(s,/<TdeeDashboardReviewCard/);});
function weightUnits(){const file=path.join(root,'utils/weightUnits.ts');const m=new Module(file,module);m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);return m.exports;}
function renderComponent(name,unit,rate,observed={estimate:null,program:null,loading:false,error:null},intro=null){
 const journey=derive({...base,checkIns:rows});journey.trend.kgPerWeek=rate;journey.currentWeightKg=journey.goalWeightKg=70;journey.startWeightKg=rate===0?70:80;
 const state={dashboardJourney:intro?.journey??journey},react={createElement:(type,props,...children)=>typeof type==='function'?type({...props,children}):({type,props,children}),useState:v=>[v,()=>{}],useEffect:()=>{},useLayoutEffect:()=>{},useRef:v=>({current:v})};react.default=react;react.Fragment='Fragment';
 const native={StyleSheet:{create:x=>x,hairlineWidth:1},Platform:{select:x=>x.ios},useWindowDimensions:()=>({width:375,fontScale:1}),View:'View',Text:'Text',ScrollView:'ScrollView',TouchableOpacity:'TouchableOpacity',ActivityIndicator:'ActivityIndicator',Modal:'Modal',Pressable:'Pressable'};
 const file=path.join(root,'components',name+'.tsx'),m=new Module(file,module);m.require=id=>{
 if(id==='./DashboardStatInfo'){const filename=path.join(root,'components/DashboardStatInfo.tsx'),child=new Module(filename,module);child.require=m.require;child._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);return child.exports;}
 if(id==='expo-router')return {useRouter:()=>({push:()=>{}})};
 if(id==='./TdeeDashboardReviewCard')return {TdeeDashboardReviewCard:()=>null};
 if(id==='react')return react;if(id==='react-native')return native;if(id==='react-native-svg')return {default:'Svg',Path:'Path',Circle:'Circle',Line:'Line',Text:'SvgText'};
 if(id==='react-i18next')return {useTranslation:()=>({i18n:{language:intro?.language??'en'},t:x=>x})};if(id==='expo-linear-gradient')return {LinearGradient:'LinearGradient'};
 if(id==='@/hooks/useProgressIntelligence')return {useProgressIntelligence:()=>({state,loading:false,error:null,refresh:()=>{}})};
 if(id==='@/hooks/useWeightDisplayUnit')return {useWeightDisplayUnit:()=>unit};if(id==='@/utils/weightUnits')return weightUnits();
 if(id==='@/styles/commonStyles')return {colors:{}};if(id==='./ProgressCard'){if(!intro)return {WeightProgressMiniChart:'WeightProgressMiniChart'};const filename=path.join(root,'components/ProgressCard.tsx'),child=new Module(filename,module);child.require=m.require;child._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);return child.exports;}
 if(id==='@/hooks/useDynamicTdee')return {useDynamicTdee:()=>observed};
 if(id==='@/hooks/useDailyBurnLoggedProgress')return {useDailyBurnLoggedProgress:()=>observed.logged??null};
 if(id==='@/utils/dashboardBurnStatus')return load('utils/dashboardBurnStatus.ts');
 if(id==='@/utils/canonicalGoalWeight')return load('utils/canonicalGoalWeight.ts');
 if(id==='@/utils/dashboardArrivalEstimate')return load('utils/dashboardArrivalEstimate.ts');
 if(id==='@/utils/dashboardBurnGuidance')return load('utils/dashboardBurnGuidance.ts');
 if(id==='@/utils/tdeePresentation')return {observationStatus:()=> 'collecting',observationStatusText:()=> 'Collecting'};
 throw Error('Unexpected module '+id);
 };
 m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
 return JSON.stringify(m.exports.default({userId:'synthetic-owner',isDark:false,layout:'stacked',savedPlan:intro?.plan,restartProfile:(intro?.journey??journey)?{id:'synthetic-owner',journey_start_date:(intro?.journey??journey).journeyStartDate,journey_start_weight:(intro?.journey??journey).startWeightKg,goal_weight:(intro?.journey??journey).goalWeightKg}:null}));
}
test('actual UI render functions support loss, zero/maintenance, gain and goal reached in kg/lb without throwing',()=>{for(const component of ['GoalWeightCard','ProgressCard','ObservedActivityCard'])for(const unit of ['kg','lb'])for(const rate of [-.7,0,.7]){const rendered=renderComponent(component,unit,rate);assert.ok(rendered.includes(unit),`${component}/${unit}/${rate}`);assert.ok(!rendered.includes('NaN'));if(component==='ObservedActivityCard'){const numeric=(rate>0?'+':'')+weightUnits().displaySignedRateKg(rate,unit).toFixed(2);assert.ok(rendered.includes(JSON.stringify(numeric)),`observed signed number ${numeric} missing`);}if(component==='GoalWeightCard'){const numeric=Number(weightUnits().displaySignedRateKg(70,unit).toFixed(1)).toString();assert.ok(rendered.includes(JSON.stringify(numeric)),`verified goal number ${numeric} missing`);}}});
test('signed kg/lb rate conversion is reversible and zero safe',()=>{const u=weightUnits();assert.equal(u.displaySignedRateKg(0,'lb'),0);assert.ok(Math.abs(u.displaySignedRateKg(-.7,'lb')*u.KG_PER_LB+.7)<1e-10);});
test('dashboard refreshed accepted goals cannot retain previous owner or stale read',()=>{const s=fs.readFileSync(path.join(root,'app/(tabs)/dashboard.tsx'),'utf8');for(const token of ['++loadRevision.current','verifiedAuth.data.user?.id !== actor','goalRes.data.user_id !== actor','setGoal(goalRes.data ?? null)','subscribeGoalChanged','dashboardActive.current'])assert.ok(s.includes(token));});
test('phone layout does not force expanded weight section into old 120px height',()=>{const s=fs.readFileSync(path.join(root,'components/GoalWeightCard.tsx'),'utf8');assert.ok(s.includes('minHeight: CHART_HEIGHT'));assert.ok(s.includes('fontScale>1.2'));assert.ok(!/bodyRow:\s*\{[^}]*\bheight:/.test(s));});
function dashboardLoaderFixture(){
 const vm=require('node:vm'),file=path.join(root,'app/(tabs)/dashboard.tsx'),source=fs.readFileSync(file,'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let fn;
 function walk(n){if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='loadData')fn=n.initializer.arguments[0].getText(ast);ts.forEachChild(n,walk);}walk(ast);assert.ok(fn);
 let actor='A';const pending=new Map(),values={user:null,goal:null,summary:null},widgets=[];
 const scope={exports:{},dashboardActive:{current:true},loadRevision:{current:0},currentOwner:{current:null},setLoading:()=>{},setRefreshing:()=>{},setUser:v=>values.user=v,setGoal:v=>values.goal=v,setTodaySummary:v=>values.summary=v,loadTodaySummary:async()=>null,toLocalDateString:()=> '2026-11-17',syncWidget:()=>widgets.push(values.user?.id),console:{error:()=>{}},supabase:{auth:{getUser:async()=>({data:{user:{id:actor}},error:null})},from(table){let owner;const q={select(){return q},eq(key,value){if(key==='id'||key==='user_id')owner=value;return q},maybeSingle(){return new Promise(resolve=>pending.set(table+owner,resolve))}};return q;}}};
 vm.runInNewContext(ts.transpileModule('exports.run = '+fn,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,scope);
 return {run:scope.exports.run,setActor:v=>actor=v,scope,values,widgets,pending};
}
test('actual dashboard loader drops delayed old-account read after newer account wins',async()=>{const f=dashboardLoaderFixture(),first=f.run();await new Promise(setImmediate);f.setActor('B');const second=f.run();await new Promise(setImmediate);f.pending.get('usersB')({data:{id:'B'},error:null});f.pending.get('goalsB')({data:{id:'goalB',user_id:'B',is_active:true},error:null});await second;assert.equal(f.values.user.id,'B');f.pending.get('usersA')({data:{id:'A'},error:null});f.pending.get('goalsA')({data:{id:'goalA',user_id:'A',is_active:true},error:null});await first;assert.equal(f.values.user.id,'B');assert.equal(f.values.goal.id,'goalB');assert.deepEqual(f.widgets,['B']);});
test('actual dashboard loader clears missing active goal instead of retaining prior target',async()=>{const f=dashboardLoaderFixture();f.values.goal={id:'old'};const run=f.run();await new Promise(setImmediate);f.pending.get('usersA')({data:{id:'A'},error:null});f.pending.get('goalsA')({data:null,error:null});await run;assert.equal(f.values.goal,null);assert.equal(f.values.user.id,'A');});
test('same-owner goal-change refresh keeps review UI mounted until verified readback',async()=>{const f=dashboardLoaderFixture();f.scope.currentOwner.current='A';f.values.user={id:'A'};f.values.goal={id:'old'};f.values.loading=false;f.scope.setLoading=v=>f.values.loading=v;const run=f.run();await new Promise(setImmediate);assert.equal(f.values.user.id,'A');assert.equal(f.values.loading,false);f.pending.get('usersA')({data:{id:'A'},error:null});f.pending.get('goalsA')({data:{id:'new',user_id:'A',is_active:true},error:null});await run;assert.equal(f.values.goal.id,'new');assert.equal(f.values.loading,false);});
test('actual observations card does not expose internal sources or generic server failure messages',()=>{
 const observed={estimate:null,program:null,loading:false,error:'private upstream failure'};
 const rendered=renderComponent('ObservedActivityCard','lb',-.7,observed);
 assert.match(rendered,/About Daily Burn/);assert.match(rendered,/Log weight on 10 different days/);
 assert.doesNotMatch(rendered,/failure|Estimate not loaded|Check my records|intake target/i);
});


test('real info modal web Escape listener handles fade-in once and cleans up on close/owner/unmount',()=>{
 const filename=path.join(root,'components/DashboardStatInfo.tsx'),source=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 function fixture(os,openedForOwner,ownerId){let changes=[],effect,added=[],removed=[],listeners=new Map();const document={addEventListener:(name,fn,capture)=>{added.push({name,fn,capture});listeners.set(name,fn);},removeEventListener:(name,fn,capture)=>{removed.push({name,fn,capture});if(listeners.get(name)===fn)listeners.delete(name);}};
 const react={createElement:(type,props,...children)=>({type,props,children}),useState:()=>[openedForOwner,v=>changes.push(v)],useEffect:()=>{},useLayoutEffect:fn=>{effect=fn;}};react.default=react;
 const m={exports:{}},vm=require('node:vm');vm.runInNewContext(source,{exports:m.exports,document,require:id=>id==='react'?react:id==='react-native'?{Platform:{OS:os},StyleSheet:{create:x=>x}}:id==='react-i18next'?{useTranslation:()=>({i18n:{language:'en'}})}:(()=>{throw Error(id)})()});const tree=m.exports.DashboardStatInfo({title:'Synthetic info',explanation:'Synthetic explanation',isDark:false,ownerId});const cleanup=effect();return{changes,added,removed,listeners,cleanup,tree};}
 const expanded=tree=>{if(tree?.props&&Object.hasOwn(tree.props,'aria-expanded'))return tree.props['aria-expanded'];for(const child of (tree?.children??[]).flat(Infinity)){const found=expanded(child);if(found!==undefined)return found;}};
 const f=fixture('web','owner-A','owner-A');assert.equal(expanded(f.tree),true);assert.equal(expanded(fixture('web',null,'owner-A').tree),false);assert.equal(expanded(fixture('web','owner-A','owner-B').tree),false);assert.equal(f.added.length,1);assert.equal(f.added[0].name,'keydown');assert.equal(f.added[0].capture,true);let prevented=0,stopped=0;const event=key=>({key,preventDefault:()=>prevented++,stopPropagation:()=>stopped++});f.listeners.get('keydown')(event('Enter'));assert.equal(f.changes.length,0);f.listeners.get('keydown')(event('Escape'));f.listeners.get('keydown')(event('Escape'));assert.deepEqual(f.changes,[null]);assert.equal(prevented,1);assert.equal(stopped,1);f.cleanup();assert.equal(f.listeners.size,0);assert.equal(f.removed[0].fn,f.added[0].fn);assert.equal(f.removed[0].capture,true);
 for(const args of [['web',null,'owner-A'],['web','owner-A','owner-B'],['ios','owner-A','owner-A'],['android','owner-A','owner-A']]){const inactive=fixture(...args);assert.equal(inactive.added.length,0);assert.equal(inactive.cleanup,undefined);}
});


test('actual day-one Goal Weight card shows 0%, a labeled plan, and exactly one hollow baseline dot in kg and lb',()=>{
 const {localCalendarDate}=load('utils/dashboardArrivalEstimate.ts');
 const today=localCalendarDate(new Date());
 const journey=derive({journeyStartDate:today,startingWeightKg:80,today,goalWeightKg:75,checkIns:[]});
 const plan={user_id:'synthetic-owner',is_active:true,start_journey_date:today,goal_type:'lose',target_weight:75,loss_rate_lbs_per_week:1};
 for(const unit of ['kg','lb']){
  const rendered=renderComponent('GoalWeightCard',unit,0,undefined,{journey,plan});
  assert.match(rendered,/"0%"/);assert.match(rendered,/Planned arrival/);assert.match(rendered,/Saved starting point and goal weight; no weigh-ins yet/);
  assert.match(rendered,/Starting point/);assert.equal((rendered.match(/"type":"Circle"/g)||[]).length,1);
  assert.match(rendered,/"r":5.7/);assert.doesNotMatch(rendered,/"type":"Path"|NaN/);
 }
});


test('same-day dashboard render keeps a distinct saved 180 lb baseline and 179 lb weigh-in',()=>{
 const kgPerLb=.45359237,date='2026-09-15';
 const journey=derive({journeyStartDate:date,startingWeightKg:180*kgPerLb,today:date,goalWeightKg:175*kgPerLb,checkIns:[{date,weight:179*kgPerLb}]});
 const lb=renderComponent('GoalWeightCard','lb',0,undefined,{journey});
 for(const copy of ['"180"','"175"','20%','4 lb to goal','○ Starting point'])assert.ok(lb.includes(copy),copy);
 assert.match(lb,/Saved starting point, recorded weigh-ins and goal-weight chart/);
 assert.equal((lb.match(/"type":"Circle"/g)||[]).length,2);
 const dayLabels=[];
 const visit=node=>{if(Array.isArray(node)){node.forEach(visit);return;}if(!node||typeof node!=='object')return;if(node.type==='SvgText'&&node.children.includes('09-15'))dayLabels.push(node);visit(node.children);};
 visit(JSON.parse(lb));
 assert.equal(dayLabels.length,1);
 const kg=renderComponent('GoalWeightCard','kg',0,undefined,{journey});
 for(const copy of ['"81.6"','"79.4"','20%','1.8 kg to goal'])assert.ok(kg.includes(copy),copy);
});

test('Daily Burn render only lists actual progress and missing items, with no navigation',()=>{
 const missing={status:'paused',reason:'missing_intake',dataNeeds:{kind:'diary',action:'complete',dates:['2026-11-10','2026-11-11']},trackingProgress:{weightDays:10,spanDays:21,diary:{loggedDays:19,days:21}}};
 const verified=renderComponent('ObservedActivityCard','lb',0,{estimate:missing,program:{premium:true,enabled:true,estimate:missing},loading:false,error:null});
 assert.match(verified,/Food: 19 of 21 days logged/);
 assert.match(verified,/2 missing days: Nov 10, Nov 11/);
 assert.doesNotMatch(verified,/Check my records|Open diary|Open weight/);
 const goal=renderComponent('GoalWeightCard','lb',0);
 assert.match(goal,/goalWeightCard.estArrival/);
 assert.doesNotMatch(goal,/About goalWeightCard.title|conditional estimate/);
});

test('Weight Trend shows canonical distinct-date progress and minimum span without a date range or false 14-day lookback',()=>{
 const journey=derive({...base,checkIns:[{date:base.today,weight:80},{date:base.today,weight:80},{date:'2026-11-18',weight:88}]});
 assert.equal(journey.trend.count,1);
 const en=renderComponent('ObservedActivityCard','lb',0,undefined,{journey});
 const es=renderComponent('ObservedActivityCard','kg',0,undefined,{journey,language:'es'});
 assert.match(en,/1 of 8 weigh-ins logged/);
 assert.match(en,/first and last weigh-ins need to be at least 14 days apart/);
 assert.match(es,/1 de 8 pesajes registrados/);
 assert.match(es,/Entre tu primer y último pesaje debe haber al menos 14 días/);
 assert.doesNotMatch(en,/2026-11-17|last 14 days|→/);
 assert.doesNotMatch(es,/2026-11-17|últimos 14 días|→/);
});
