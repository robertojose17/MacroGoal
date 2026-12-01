const assert=require('node:assert/strict'), ts=require('typescript'), vm=require('node:vm');
const fs=require('node:fs');
const tracker=fs.readFileSync('app/tracker/[id].tsx','utf8'),tiles=fs.readFileSync('components/CheckInTilesCard.tsx','utf8');
const js=(source,tsx=false)=>{const r=ts.transpileModule(source,{reportDiagnostics:true,fileName:tsx?'screen.tsx':'handler.ts',compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}});assert.deepEqual(r.diagnostics.map(d=>d.messageText),[]);return r.outputText};
const mount=(from, opts={})=>{
 const stateWrites=[],focus=[],nav=[],pending=[];let fetch=0,now=10000;
 const e=(type,props)=>({type,props}); const noop=()=>{}; const simple =new Proxy({},{get:(_,k)=>k});
 const React={useRef:current=>({current}),useState:x=>[x,v=>stateWrites.push(v)],useCallback:f=>f,useEffect:noop};
 const runtime={'react':React,'react/jsx-runtime':{jsx:e,jsxs:e,Fragment:'Fragment'},'react-native':{...simple,View:'View',Text:'Text',StyleSheet:{create:x=>x},ScrollView:'ScrollView',RefreshControl:'RefreshControl',Pressable:'Pressable'},'expo-router':{Stack:{Screen:'Screen'},useNavigation:()=>({getState:()=>opts.state,goBack:()=>nav.push('native-pop')}),useRouter:()=>({dismissTo:(route)=>{nav.push(route);if(opts.throwFirst&&nav.length===1)throw Error('not ready');}}),useLocalSearchParams:()=>({id:opts.id??'id1',from}),useFocusEffect:f=>focus.push(f)},'@/hooks/useColorScheme':{useColorScheme:()=>'light'},'@/styles/commonStyles':{colors:simple,spacing:simple,borderRadius:simple},'@/hooks/useSteps':{useSteps:()=>({})},'@/hooks/useWeightDisplayUnit':{useWeightDisplayUnit:()=>null},'react-i18next':{useTranslation:()=>({t:x=>({ 'common.back': 'Back' }[x]??x)})},'@/utils/trackersApi':{listTrackers:()=>{fetch++;return new Promise(resolve=>pending.push(resolve))},listEntries:()=>new Promise(resolve=>pending.push(resolve))}};
 const exports={};vm.runInNewContext(js(tracker,true),{exports,require:id=>runtime[id]??simple,Date:class extends Date{static now(){return now}},console:{log:noop,error:noop}});
 const root=exports.default();
 return {stateWrites,focus,nav,pending,tick:ms=>{now+=ms;},get reads(){return fetch},header:root.props.children[0].props.options};
};
const flush=()=>new Promise(r=>setImmediate(r));
(async()=>{
const start=tiles.indexOf('const handleTilePress ='); const end=tiles.indexOf('const bgColor',start);
const fn=new Function('router','weightTracker','stepsTracker','gymTracker',js(tiles.slice(start,end)+'\nreturn handleTilePress;'));
const nav=[]; const press=fn({push:r=>nav.push(r)},{id:'w'},{id:'s'},{id:'g'});
for(const k of ['weight','steps','gym'])press(k);
assert.deepEqual(nav.map(x=>[x.pathname,x.params.id,x.params.from]),[['/tracker/[id]','w','dashboard'],['/tracker/[id]','s','dashboard'],['/tracker/[id]','g','dashboard']]);
const branch={index:1,routes:[{name:'(tabs)',state:{index:0,routes:[{name:'dashboard'}]}},{name:'tracker/[id]'}]};
const onDashboard=mount('dashboard',{state:branch});const blur=onDashboard.focus[0]();const back=onDashboard.header.headerLeft().props.onPress;
back();back();assert.deepEqual(onDashboard.nav,['native-pop']);
onDashboard.pending[0]([{id:'id1'}]);await flush();onDashboard.pending[1]([{id:'entries-while-focused'}]);await flush();
assert(onDashboard.stateWrites.some(v=>Array.isArray(v)&&v[0]?.id==='entries-while-focused'));
onDashboard.tick(701);back();assert.deepEqual(onDashboard.nav,['native-pop','native-pop']);
blur();onDashboard.tick(701);back();assert.equal(onDashboard.nav.length,2);
onDashboard.focus[0]();back();assert.equal(onDashboard.nav.length,3);
for(const route of nav){
 const stack={...branch,routes:[branch.routes[0],{name:'tracker/[id]',params:route.params}]};
 const history=mount(route.params.from,{state:stack,id:route.params.id});
 const leave=history.focus[0]();
 const tap=history.header.headerLeft().props.onPress;tap();tap();
 assert.deepEqual(history.nav,['native-pop']);
 history.pending[0]([{id:route.params.id}]);await flush();
 history.pending[1]([{id:'matching-'+route.params.id}]);await flush();
 assert(history.stateWrites.some(x=>Array.isArray(x)&&x[0]?.id==='matching-'+route.params.id));
 history.tick(701);tap();assert.deepEqual(history.nav,['native-pop','native-pop']);
 leave();history.tick(701);tap();assert.equal(history.nav.length,2);
}
const noParent=mount('dashboard');noParent.focus[0]();const b=noParent.header.headerLeft().props.onPress;b();b();assert.deepEqual(noParent.nav,['/(tabs)/dashboard']);noParent.tick(701);b();assert.equal(noParent.nav.length,2);
const wrongTab=mount('dashboard',{state:{index:1,routes:[{name:'(tabs)',state:{index:0,routes:[{name:'(home)'}]}},{name:'tracker/[id]'}]}});const clean=wrongTab.focus[0]();wrongTab.header.headerLeft().props.onPress();assert.deepEqual(wrongTab.nav,['/(tabs)/dashboard']);const before=wrongTab.stateWrites.length;clean();wrongTab.pending[0]([{id:'id1'}]);await flush();assert.equal(wrongTab.stateWrites.length,before);
const nonDashboard=mount(undefined);assert.equal(nonDashboard.header.headerLeft,undefined);
const throws=mount('dashboard',{throwFirst:true});throws.focus[0]();const c=throws.header.headerLeft().props.onPress;c();c();assert.equal(throws.nav.length,2);
console.log('PASS 658 candidate: no-op retry, no premature read cancellation, known Dashboard native pop, missing/foreign route fallback, blur stale result, refocus, unchanged non-Dashboard, sync throw retry');
})().catch(e=>{console.error(e);process.exitCode=1});
