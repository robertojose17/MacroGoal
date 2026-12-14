const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const React=require('react');
const root=path.resolve(__dirname,'..');
const id='0b86b1d2-5927-4e91-ad44-ee278274b04a';
const target={planId:id,date:'2026-12-14',meal:'lunch'};
function read(file){return fs.readFileSync(path.join(root,file),'utf8');}
function compile(file, imports={}){
  const exports={};
  const requireModule=name=>{
    if(name in imports) return imports[name];
    if(name.startsWith('@/')||name.startsWith('.')){
      const p=name.startsWith('@/')?name.slice(2):path.join(path.dirname(file),name);
      return compile(p.endsWith('.ts')?p:p+'.ts',imports);
    }
    return require(name);
  };
  const source=ts.transpileModule(read(file),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText;
  new Function('exports','require',source)(exports,requireModule);
  return exports;
}
function treeText(node){
  if(typeof node==='string')return node;
  if(Array.isArray(node))return node.map(treeText).join(' ');
  return node?.props ? treeText(node.props.children) : '';
}
const contract=compile('utils/planRecipePaywall.ts');
test('plan-specific upgrade resumes exactly the original slot for the verified owner only',()=>{
  const params={source:'feature_gate',...contract.planRecipeOfferParams(target,'same-owner')};
  assert.deepEqual(contract.planRecipeResumeRoute(params,'same-owner'),{pathname:'/plan-recipe-picker',params:{...target,afterUpgradeOwner:'same-owner'}});
  assert.equal(contract.planRecipeResumeRoute(params,'other-owner'),null);
  assert.equal(contract.planRecipeResumeRoute(params,null),null);
  for(const invalid of [{recipePlanId:'bad-id'},{recipePlanMeal:'other'},{recipePlanDate:'invalid'},{source:'template_plan'}]){
    assert.equal(contract.planRecipeResumeRoute({...params,...invalid},'same-owner'),null);
  }
  const s=read('app/subscription.tsx');
  assert.equal((s.match(/if \(nextRecipe\) \{ router.replace\(nextRecipe\); return; \}/g)||[]).length,2);
  assert.match(s,/const contextualTop = fromPlanRecipe \? planRecipePaywallCopy/);
});
test('recipe paywall leads with adding recipes, then weekly scheduling and groceries in both languages',()=>{
  for(const es of [false,true]){
    const [add,schedule,list]=contract.planRecipePaywallCopy(es).benefits;
    assert.match(add.title,/Add recipes|Añade recetas/);
    assert.match(schedule.title,/Schedule your whole week|Programa la semana completa/);
    assert.match(list.title,/grocery list|lista de compras/);
  }
});
function pickerHarness(params,{premium=false,owned=true,loading=false,error=null}={}){
  let state=[],effects=[],calls=[],cursor=0,ref={current:false};
  const query={select:()=>query,eq:(...args)=>{calls.push(args);return query;},abortSignal:()=>query,
    maybeSingle:async()=>({data:owned?{id}:null,error:null})};
  const runtime={...React,useEffect:(fn)=>effects.push(fn),useRef:()=>ref,useState:init=>{
    const i=cursor++;
    if(!(i in state))state[i]=init;
    return [state[i],x=>{state[i]=typeof x==='function'?x(state[i]):x;}];
  }};
  const router={replace:r=>calls.push(['replace',r]),canGoBack:()=>true,back:()=>calls.push(['back'])};
  const {default:Picker}=compile('app/plan-recipe-picker.tsx',{
    react:runtime,'react-native':new Proxy({StyleSheet:{create:x=>x}},{get:(o,k)=>o[k]??String(k)}),
    'expo-router':{Stack:{Screen:'Screen'},useLocalSearchParams:()=>params,useRouter:()=>router},
    'react-native-safe-area-context':{SafeAreaView:'SafeAreaView'},
    '@/hooks/usePremium':{usePremium:()=>({ownerId:'same-owner',isPremium:premium,loading,error,refreshPremiumStatus:()=>{}})},
    '@/hooks/useRecipeFinder':{},'@/hooks/useColorScheme':{useColorScheme:()=> 'light'},
    '@/lib/localization':{getAppLocale:()=> 'en'},'@/styles/commonStyles':{colors:{},spacing:{}},
    '@/lib/supabase/client':{supabase:{from:table=>{calls.push(['table',table]);return query;}}},
    '@/components/RecipeImage':{},'@/utils/premiumCheckpoints':{premiumEntry:source=>({pathname:'/subscription',params:{source}})},
  });
  return {calls,step:async(validate=false)=>{cursor=0;effects=[];const tree=Picker();
    if(validate)effects[0]();effects[1]();await new Promise(r=>setImmediate(r));return tree;}};
}
test('actual Add Recipe screen replaces the Free gate once and does not render the old dead end',async()=>{
  const h=pickerHarness(target);await h.step(true);const tree=await h.step();await h.step();
  assert.deepEqual(h.calls.filter(c=>c[0]==='replace'),[['replace',{pathname:'/subscription',params:{source:'feature_gate',...contract.planRecipeOfferParams(target,'same-owner')}}]]);
  assert(h.calls.some(c=>c[0]==='user_id'&&c[1]==='same-owner'));
  assert.doesNotMatch(treeText(tree),/requires an active plan/);
});
test('actual picker shows the recipe list for Premium, never sells for missing plans, and never loops after checkout',async()=>{
  const premium=pickerHarness(target,{premium:true});await premium.step(true);
  const tree=await premium.step();
  assert(tree.props.children.some(n=>n?.type?.name==='RecipeList'));
  assert(!premium.calls.some(c=>c[0]==='replace'));
  for(const [params,options] of [[target,{owned:false}],[{...target,afterUpgradeOwner:'same-owner'},{}],[{...target,afterUpgradeOwner:'other-owner'},{premium:true}]]){
    const h=pickerHarness(params,options);await h.step(true);const view=await h.step();
    assert(!h.calls.some(c=>c[0]==='replace'));
    assert(!view.props.children.some(n=>n?.type?.name==='RecipeList'));
  }
});
test('demo fixtures are seven fictional menus with no catalog or save identifiers',()=>{
  const {weeklyPlanningDemo}=compile('utils/weeklyPlanningDemo.ts');
  const en=weeklyPlanningDemo(false),es=weeklyPlanningDemo(true);
  assert.equal(en.length,7);
  assert.deepEqual(en.map(x=>x.totals),es.map(x=>x.totals));
  for(const day of en){
    assert.equal(day.items.length,4);
    for(const row of day.items){
      assert.match(row.food_name,/^Sample /);
      assert.deepEqual(Object.keys(row).sort(),['food_name','grams','meal_type']);
    }
  }
});
test('demo and real week use the same view; only confirmed Premium can mount the real plan',()=>{
  const source=read('app/weekly-plan-preview.tsx');
  assert.match(source,/if\(mode==='live' && paid\) return <LiveStarterWeek/);
  const sample=source.split('function SampleWeek')[1].split('function LiveStarterWeek')[0];
  assert.match(sample,/weeklyPlanningDemo\(es\)/);
  assert.match(sample,/<WeeklyPlanningView demo /);
  assert.doesNotMatch(sample,/supabase|commitPlanningDay|saveCompleteMealPlan|AsyncStorage|buildStarterWeek/);
  const real=source.split('function LiveStarterWeek')[1];
  assert.match(real,/<WeeklyPlanningView demo=\{false\}/);
  assert.match(real,/fictional\. Nothing here is saved or scheduled/);
});

test('Planning teaches the week, shopping and food check first; its demo is secondary and there is no dismiss button',()=>{
  const {WeeklyPlanningCard}=compile('components/WeeklyPlanningCard.tsx',{
    'react-native':{Text:'Text',TouchableOpacity:'TouchableOpacity',View:'View'}
  });
  let opened=0,dismissed=0;
  const props={onPress:()=>++opened,onDismiss:()=>++dismissed};
  for(const es of [false,true])for(const dark of [false,true]){
    const card=WeeklyPlanningCard({...props,es,dark});
    const children=card.props.children;
    assert.equal(children[0].props.accessibilityRole,'header');
    assert.match(treeText(children[0]),/Plan once|Planea una vez/);
    assert.match(treeText(children[1]),/Premium/);
    assert.match(treeText(children[1]),/grocery list|una sola lista/);
    assert.match(treeText(children[1]),/Food.*✓/);
    assert.equal(children.filter(child=>child.type==='TouchableOpacity').length,1);
    assert.match(treeText(children[2]),/View Demo|Ver demo/);
    assert.match(children[2].props.accessibilityHint,/fictional|ficticios/);
    children[2].props.onPress();
  }
  assert.equal(opened,4);
  assert.equal(dismissed,0);
  const foodNudge=WeeklyPlanningCard({...props,es:false,dark:false,afterCheck:true});
  foodNudge.props.children[0].props.children[1].props.onPress();
  assert.equal(dismissed,1,'the separate after-check Food nudge is unchanged');
  for(const platform of ['ios','android']){
    const file=read('app/(tabs)/(home)/index.'+platform+'.tsx');
    const planner=file.indexOf('<WeeklyPlanningCard es={planningEs} dark={isDark} onPress={openWeekPreview}/>');
    assert(planner>=0 && planner<file.indexOf('/* Week selector + macro card */',planner));
  }
});
