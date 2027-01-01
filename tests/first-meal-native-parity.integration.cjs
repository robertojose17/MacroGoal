const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), ts=require('typescript');
const root=path.resolve(__dirname,'..'), owner='owner-A', other='owner-B';
let platform,segments,context, pushes, effects, notification, backRegistrations, refreshes;
const comp=name=>Object.assign(()=>null,{displayName:name});
const Legacy=comp('LegacyFirstMeal'), Icon=comp('Icon'), Footer=comp('Footer'), Tabs=comp('Tabs'), Redirect=comp('Redirect');Tabs.Screen=comp('Screen');
const tokens=Object.fromEntries(['ActivityIndicator','View','Modal','ScrollView','Text','TouchableOpacity'].map(n=>[n,comp(n)]));
const React={createElement:(type,props,...children)=>({type,props:props||{},children}),useContext:()=>context,useEffect:fn=>{const cleanup=fn();if(cleanup)effects.push(cleanup)},useReducer:()=>[0,()=>refreshes++],useRef:v=>({current:v}),useCallback:fn=>fn};
const rn={...tokens,Platform:{get OS(){return platform}},StyleSheet:{create:x=>x,absoluteFillObject:{}},BackHandler:{addEventListener:(_ev,fn)=>{backRegistrations.push(fn);return{remove(){}}}}};
const mocks={
 react:{__esModule:true,default:React,...React},'react-native':rn,'expo-router':{Tabs,Redirect,useSegments:()=>segments,useRouter:()=>({push:r=>pushes.push(r)})},
 'react-i18next':{useTranslation:()=>({t:x=>x,i18n:{resolvedLanguage:'en'}})},'@/features/onboarding/entryContext':{OnboardingEntry:{}},
 '@/hooks/useFirstMealOfferExpiry':{useFirstMealOfferExpiry:()=>{}},
 '@/hooks/useFirstAppNotificationPrompt':{useFirstAppNotificationPrompt:v=>notification.push(v)},'@/components/IconSymbol':{IconSymbol:Icon},'@/styles/commonStyles':{colors:{}},'@/hooks/useColorScheme':{useColorScheme:()=> 'light'},
 '@/components/AdBannerFooter':{AdBannerFooter:Footer},'@/components/OnboardingFirstMealPrompt':{__esModule:true,default:Legacy},
};
function makeLoader() { const cache={};function load(name) {if(mocks[name])return mocks[name];const rel=name.replace(/^@\//,'');let file;
 for(const ext of ['', '.ts','.tsx']){const cand=path.join(root,rel+ext);if(fs.existsSync(cand)){file=cand;break}}
 if(!file)throw Error('unexpected import '+name);if(cache[file])return cache[file].exports;
 const source=fs.readFileSync(file,'utf8'),res=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React,esModuleInterop:true},reportDiagnostics:true,fileName:file});
 assert.equal(res.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,'transpile '+file);
 const mod={exports:{}};cache[file]=mod;new Function('require','module','exports',res.outputText)(load,mod,mod.exports);return mod.exports;
 }return load;}
function reset(os,route=['(tabs)','(home)'],o=owner,gate='verified'){platform=os;segments=route;context={owner:o,gate:{state:gate,owner:o}};pushes=[];effects=[];notification=[];backRegistrations=[];refreshes=0;}
function render(loader){const result=loader('app/(tabs)/_layout').default();if(result.type===Redirect||result.type===tokens.View)return {result,tab:null};return {result,tab:result.type(result.props)};}
function find(node,cond){if(!node||typeof node!=='object')return null;if(cond(node))return node;for(const c of node.children??[]){const m=find(c,cond);if(m)return m}return null}
const getFood=(r,loader)=>find(r.tab,n=>n.type===loader('@/components/FirstMealFoodPrompt').default);
const getLegacy=r=>find(r.tab,n=>n.type===Legacy);
const show=(r,loader)=>assert.ok(getFood(r,loader));
let tests=0;function test(name,fn){fn();tests++;console.log('PASS',name)}
for(const os of ['ios','android']){
 for(const action of ['search','scan','skip']){
 test(os+' staged Food prompt '+action+' and one-shot navigation',()=>{reset(os);const l=makeLoader();const {firstMealAutoOpen,firstMealOffer}=l('@/features/onboarding/firstMealOffer');firstMealAutoOpen.stage(owner);firstMealOffer.stage(owner);const r=render(l);assert.equal(r.result.props.key,owner);show(r,l);assert.equal(notification[0],true);assert.equal(getLegacy(r),null);
 const choose=getFood(r,l).props.onChoose;choose(action);choose(action);assert.equal(pushes.length,action==='skip'?0:1);assert.equal(firstMealAutoOpen.available(owner),false);assert.equal(firstMealOffer.available(owner),false);
 if(action!=='skip'){assert.equal(pushes[0].pathname,action==='search'?'/add-food':'/barcode-scanner');assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(pushes[0].params.date));assert.ok(['breakfast','lunch','dinner','snack'].includes(pushes[0].params.meal));assert.equal(action==='search'?pushes[0].params.firstMealSearch:pushes[0].params.mode,action==='search'?'1':'diary');}
 const after=render(l);assert.equal(getFood(after,l),null);assert.equal(notification.at(-1),false);
 });}
 test(os+' deep Food route or Coach does not expose staged Food prompt',()=>{reset(os,['(tabs)','(home)','details']);const l=makeLoader();l('@/features/onboarding/firstMealOffer').firstMealAutoOpen.stage(owner);assert.equal(getFood(render(l),l),null);segments=['(tabs)','coach'];assert.equal(getFood(render(l),l),null);});
 test(os+' verified gate and owner isolation',()=>{reset(os,['(tabs)','(home)'],other);const l=makeLoader();const offer=l('@/features/onboarding/firstMealOffer').firstMealAutoOpen;offer.stage(owner);assert.equal(getFood(render(l),l),null);offer.stage(other);context.gate.state='incomplete';assert.equal(render(l).result.type,Redirect);});
 test(os+' delayed click after unmount cannot navigate',()=>{reset(os);const l=makeLoader();const offer=l('@/features/onboarding/firstMealOffer').firstMealAutoOpen;offer.stage(owner);const choose=getFood(render(l),l).props.onChoose;for(const f of effects)f();choose('search');assert.equal(pushes.length,0);});
 test(os+' expired offer click does not navigate and causes refresh',()=>{reset(os);const l=makeLoader();const offer=l('@/features/onboarding/firstMealOffer').firstMealAutoOpen;offer.stage(owner);const choose=getFood(render(l),l).props.onChoose;offer.stage(owner,Date.now()-400000);choose('search');assert.equal(pushes.length,0);assert.equal(refreshes,1);});
 test(os+' actual overlay component options, hardware back platform guard',()=>{reset(os);const l=makeLoader();const choices=[];const view=l('@/components/FirstMealFoodPrompt').default({visible:true,overlay:true,onChoose:x=>choices.push(x)});for(const x of ['search','scan','skip']){const btn=find(view,n=>n.props?.testID==='first-meal-'+x);assert.ok(btn);btn.props.onPress();}assert.deepEqual(choices,['search','scan','skip']);assert.equal(backRegistrations.length,os==='android'?1:0);if(os==='android'){assert.equal(backRegistrations[0](),true);assert.equal(choices.at(-1),'skip');}});
}
test('web auto offer unaffected; prior legacy Coach path preserved',()=>{reset('web');const l=makeLoader();const f=l('@/features/onboarding/firstMealOffer');f.firstMealAutoOpen.stage(owner);assert.equal(getFood(render(l),l),null);segments=['(tabs)','coach'];f.firstMealOffer.stage(owner);const r=render(l);assert.ok(getLegacy(r));assert.equal(getFood(r,l),null);});
test('iOS legacy explicit Coach path preserved but no staged Food duplication',()=>{reset('ios',['(tabs)','coach']);const l=makeLoader();l('@/features/onboarding/firstMealOffer').firstMealOffer.stage(owner);const r=render(l);assert.ok(getLegacy(r));assert.equal(getFood(r,l),null);});
console.log(tests+' source-level fixture cases passed; mocked React Native, not real device QA');
