const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {test}=require('node:test');
const ts=require(process.env.BARCODE_RECOVERY_NODE_MODULES ? process.env.BARCODE_RECOVERY_NODE_MODULES+'/typescript' : 'typescript');

const source=readFileSync(path.join(__dirname,'../app/barcode-scanner.tsx'),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{
  target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS,
  jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true,
}}).outputText;
const event={type:'ean13',data:'012345678905'};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise};};
const wait=async()=>{for(let n=0;n<32;n++)await Promise.resolve();};
const success=value=>({ok:true,status:200,json:async()=>value});
const product={found:true, source:'catalog',item:{id:'existing',name:'Fixture syrup'}};
const missing={found:false,lookup_outcome:'confirmed_missing'};

function fixture({canGoBack=true,permission={status:'granted',granted:true},auth,fetch,route={}}={}){
  const slots=[],effects=[],calls=[],listeners=new Set(),requests=[];
  let cursor=0,focused=true,focusCleanup,focusEffect,tree;
  let previousFocus=false;
  const depsEqual=(a,b)=>a?.length===b?.length&&a?.every((x,i)=>Object.is(x,b[i]));
  const appState={currentState:'active',addEventListener(_name,fn){listeners.add(fn);return {remove:()=>listeners.delete(fn)};}};
  const react={
    useRef(v){const i=cursor++;return slots[i]??={current:v};},
    useState(v){const i=cursor++;if(!(i in slots))slots[i]=typeof v==='function'?v():v;return [slots[i],x=>{slots[i]=typeof x==='function'?x(slots[i]):x;}];},
    useCallback(f,deps){const i=cursor++;const prior=slots[i];if(!prior||!depsEqual(prior.deps,deps))slots[i]={f,deps};return slots[i].f;},
    useEffect(f,deps){const i=cursor++;if(!slots[i]||!depsEqual(slots[i].deps,deps))effects.push(()=>{slots[i]?.cleanup?.();slots[i]={deps,cleanup:f()};});},
  };
  const params={meal:'lunch',date:'2026-11-24',mode:'diary',...route};
  const router={canGoBack:()=>canGoBack,back:()=>calls.push(['back']),push:x=>calls.push(['push',x]),replace:x=>calls.push(['replace',x])};
  const jsx=(type,props)=>({type,props});
  const modules={
    react,'react/jsx-runtime':{jsx,jsxs:jsx},
    'react-native':new Proxy({Platform:{OS:'ios'},AppState:appState,StyleSheet:{create:x=>x,absoluteFillObject:{}},Linking:{openURL(){}}},{get:(o,k)=>o[k]??k}),
    'expo-router':{useRouter:()=>router,useLocalSearchParams:()=>params,useFocusEffect:f=>{focusEffect=f;}},
    'react-i18next':{useTranslation:()=>({t:k=>k,i18n:{language:'en'}})},
    '@react-navigation/native':{useIsFocused:()=>focused},
    'react-native-safe-area-context':{SafeAreaView:'SafeAreaView'},
    'expo-camera':{CameraView:'CameraView',useCameraPermissions:()=>[permission,()=>{}]},
    '@/styles/commonStyles':{colors:{},spacing:{},borderRadius:{},typography:{}},
    '@/components/IconSymbol':{IconSymbol:'IconSymbol'},
    '@/utils/dateUtils':{toLocalDateString:()=>params.date},
    '@/lib/supabase/client':{SUPABASE_PROJECT_URL:'https://fixture.invalid',supabase:{auth:{getSession:auth??(async()=>({data:{session:{access_token:'fixture'}}}))}}},
    '@/utils/packageBarcodeInput':require('../utils/packageBarcodeInput.ts'),
    '@/utils/recoveryRouteContext':{recoveryRouteContext:require('../utils/recoveryRouteContext.ts').recoveryRouteContext},
    '@/utils/servingParser':{buildSyntheticOffData:x=>({product_name:x.name})},
    '@/utils/scannedMeasuredPortion':{scanPortionDetailsData:x=>x},
  };
  const m={exports:{}};
  vm.runInNewContext(code,{module:m,exports:m.exports,require:name=>{assert.ok(name in modules,name);return modules[name];},
    console:{log(){},error(){}},AbortController,setTimeout:()=>0,clearTimeout(){},
    fetch:async(_url,options)=>{requests.push(options);return fetch?fetch(options):success(product);},
  });
  const render=()=>{
    cursor=0;
    tree=m.exports.default();
    effects.splice(0).forEach(f=>f());
    if(previousFocus&&!focused)focusCleanup?.();
    if(!previousFocus&&focused)focusCleanup=focusEffect?.();
    previousFocus=focused;
    return tree;
  };
  function find(match,node){
    if(!node||typeof node!=='object')return;
    if(Array.isArray(node)){for(const child of node){const found=find(match,child);if(found)return found;}return;}
    if(match(node))return node;
    return find(match,node.props?.children);
  }
  render();
  return {render,calls,requests,
    camera:()=>find(x=>x.type==='CameraView',tree),
    photoFallback:()=>find(x=>x.props?.testID==='barcode-package-photo',tree),
    search:()=>find(x=>x.props?.testID==='barcode-search-by-name',tree),
    close:()=>find(x=>x.props?.testID==='barcode-scanner-close',tree),
    focus:v=>{focused=v;render();render();},
    app:v=>{appState.currentState=v;for(const fn of listeners)fn(v);render();},
  };
}

test('X immediately dismisses while lookup body is pending; late body and camera event cannot reopen a screen',async()=>{
  const body=deferred();
  const h=fixture({fetch:async()=>({ok:true,status:200,json:()=>body.promise})});
  const oldCamera=h.camera().props.onBarcodeScanned;
  oldCamera(event);oldCamera(event);
  await wait();h.render();
  assert.equal(h.camera(),undefined);
  assert.equal(h.requests.length,1);
  const close=h.close();
  assert.equal(close.props.accessibilityRole,'button');
  assert.equal(close.props.accessibilityLabel,'Close barcode scanner');
  close.props.onPress();close.props.onPress();h.render();
  assert.deepEqual(h.calls,[['back']]);
  assert.equal(h.requests[0].signal.aborted,true);
  oldCamera(event);body.resolve(product);await wait();h.render();
  assert.equal(h.camera(),undefined);assert.equal(h.requests.length,1);assert.deepEqual(h.calls,[['back']]);
});

for(const [title,answer,destination] of [['found',product,'/food-details'],['missing',missing,'/food-photo-capture']]){
  test(`camera stays stopped through ${title} push and covered modal; returning starts only the new camera lease`,async()=>{
    const h=fixture({fetch:async()=>success(answer)});
    const oldCamera=h.camera().props.onBarcodeScanned;
    oldCamera(event);
    await wait();h.render();
    assert.equal(h.camera(),undefined);
    assert.equal(h.calls[0][0],'push');assert.equal(h.calls[0][1].pathname,destination);
    assert.equal(h.calls[0][1].params.meal,'lunch');
    if(title==='missing')assert.equal(h.calls[0][1].params.openFrontCamera,'1');
    h.focus(false);
    assert.equal(h.camera(),undefined);assert.equal(h.close(),undefined);
    oldCamera(event);await wait();assert.equal(h.requests.length,1);
    h.focus(true);
    const newCamera=h.camera().props.onBarcodeScanned;
    oldCamera(event);await wait();assert.equal(h.requests.length,1);
    newCamera(event);await wait();assert.equal(h.requests.length,2);
  });
}

test('backgrounding cancels the active lookup and invalidates old camera callbacks through foreground',async()=>{
  const foreground=deferred();
  let calls=0;
  const h=fixture({fetch:()=> ++calls===1 ? foreground.promise : Promise.resolve(success(product))});
  const oldCamera=h.camera().props.onBarcodeScanned;
  oldCamera(event);await wait();
  h.app('inactive');assert.equal(h.camera(),undefined);assert.equal(h.requests[0].signal.aborted,true);
  h.app('background');assert.equal(h.camera(),undefined);
  h.app('active');
  const newCamera=h.camera().props.onBarcodeScanned;
  foreground.resolve(success(product));oldCamera(event);await wait();
  assert.equal(h.calls.length,0);assert.equal(h.requests.length,1);
  newCamera(event);await wait();
  assert.equal(h.calls.length,1);assert.equal(h.requests.length,2);
});

test('X is available while permission resolves and direct entry without history has a safe fallback',()=>{
  for(const permission of [null,{status:'undetermined',granted:false},{status:'denied',granted:false}]){
    const h=fixture({canGoBack:false,permission});
    assert.ok(h.close());assert.equal(h.camera(),undefined);
    h.close().props.onPress();
    assert.deepEqual(h.calls,[['replace','/(tabs)']]);
  }
});

test('dismiss while auth pending does not start fetch when auth eventually resolves',async()=>{
  const auth=deferred();
  const h=fixture({auth:()=>auth.promise});
  h.camera().props.onBarcodeScanned(event);
  h.close().props.onPress();
  auth.resolve({data:{session:{access_token:'fixture'}}});await wait();
  assert.equal(h.requests.length,0);assert.deepEqual(h.calls,[['back']]);
});

test('Amazon inventory opens front camera once, carries journal context, and never calls catalog',async()=>{
  const h=fixture(),camera=h.camera();
  for(const kind of ['ean8','ean13','upc_a','upc_e','itf14','code128','datamatrix','qr'])
    assert.ok(camera.props.barcodeScannerSettings.barcodeTypes.includes(kind),kind);
  assert.equal(h.search(),undefined);assert.equal(h.photoFallback(),undefined);
  const scan=camera.props.onBarcodeScanned;
  scan({type:'code128',data:'X00476F8C9'});scan(event);
  await wait();h.render();
  assert.equal(h.requests.length,0);assert.equal(h.calls.length,1);assert.equal(h.camera(),undefined);
  const {pathname,params}=h.calls[0][1];
  assert.equal(pathname,'/food-photo-capture');
  assert.deepEqual(JSON.parse(JSON.stringify(params)),{mode:'diary',meal:'lunch',date:'2026-11-24',type:'package_photo',openFrontCamera:'1'});
});

test('Amazon inventory stays inert in meal builder without blocking the next retail scan',async()=>{
  const h=fixture({route:{context:'my_meals_builder'}}),scan=h.camera().props.onBarcodeScanned;
  scan({type:'org.iso.Code128',data:'X00476F8C9'});
  await wait();h.render();assert.equal(h.calls.length,0);assert.equal(h.requests.length,0);
  assert.ok(h.camera());scan(event);await wait();
  assert.equal(h.requests.length,1);
  assert.equal(JSON.parse(h.requests[0].body).barcode,event.data);
});

test('GS1 QR, DataMatrix, and Code 128 send only a validated GTIN; arbitrary content remains inert',async()=>{
  for(const [type,data,raw] of [
    ['qr','https://id.gs1.org/01/09506000134352/10/Lot-1?17=271231'],
    ['org.iso.DataMatrix','010950600013435217271231'],
    ['code128','Display value',']C1010950600013435217271231'],
    ['code128','010950600013435217271231'],
    ['qr',']Q1https://id.gs1.org/01/09506000134352'],
  ]){
    const h=fixture();
    const scan=h.camera().props.onBarcodeScanned;
    for(const [kind,payload] of [
      ['qr','https://example.com/help'],
      ['qr','https://example.com/?01=09506000134352'],
      ['qr','https://example.com/01/09506000134352/other/path'],
      ['code128','09506000134352'],
      ['datamatrix',']d20109506000134353'],
    ])scan({type:kind,data:payload});
    assert.equal(h.requests.length,0);assert.equal(h.calls.length,0);
    scan({type,data,raw});await wait();
    assert.equal(h.requests.length,1);
    assert.equal(JSON.parse(h.requests[0].body).barcode,'9506000134352');
  }
});

test('worldwide retail EAN, UPC and carton GTIN still reach the numeric catalog with leading zeros',async()=>{
  for(const [type,data,expected] of [
    ['ean13','4901234567894','4901234567894'],
    ['ean8','96385074','96385074'],
    ['upc_a','012345678905','012345678905'],
    ['upc_e','04252614','042100005264'],
    ['itf14','10012345678902','10012345678902'],
  ]){
    const h=fixture();
    h.camera().props.onBarcodeScanned({type,data});await wait();
    assert.equal(h.requests.length,1,type);
    assert.equal(JSON.parse(h.requests[0].body).barcode,expected);
  }
});

test('GS1 zero-padded retail IDs find a short-only catalog row without confusing a GTIN-14 carton',async()=>{
  const {barcodeCandidates}=await import('../supabase/functions/lookup-barcode/identity.mjs');
  for(const [type,data,key] of [
    ['datamatrix',']d2010000009520000217271231','95200002'],
    ['code128',']C10100012345000058','012345000058'],
    ['qr','https://brand.example/products/nutrition/01/09521101530001/10/L24?17=271231','9521101530001'],
    ['datamatrix',']d20110012345678902','10012345678902'],
  ]){
    const stored=new Map([[key,product.item]]);
    let providerCalls=0;
    const h=fixture({fetch:async ({body})=>{
      const {barcode}=JSON.parse(body);
      const item=barcodeCandidates(barcode).map(candidate=>stored.get(candidate)).find(Boolean);
      if(!item)providerCalls++;
      return success(item?{...product,item}:missing);
    }});
    h.camera().props.onBarcodeScanned({type,data});await wait();
    assert.equal(h.requests.length,1,type);
    assert.equal(JSON.parse(h.requests[0].body).barcode,key);
    assert.equal(providerCalls,0);
    assert.equal(h.calls[0][1].pathname,'/food-details');
  }
});

test('GS1 retail controls 13 and 14 send the same UPC whether expiration precedes or follows the GTIN',async()=>{
  for(const data of [
    ']d2010001234500005817271231',
    ']d2172712310100012345000058',
    '172712310100012345000058',
    '(17)271231(01)00012345000058',
  ]){
    const h=fixture(),scan=h.camera().props.onBarcodeScanned;
    scan({type:'datamatrix',data:']d21727123110000100012345000058'}); // GTIN-like digits inside a lot number
    scan({type:'datamatrix',data:']d2172712X10100012345000058'}); // malformed date
    assert.equal(h.requests.length,0);assert.equal(h.calls.length,0);
    scan({type:'datamatrix',data});
    await wait();
    assert.equal(h.requests.length,1,data);
    scan({type:'upc_a',data:'012345000058'}); // paired 1D/2D label
    await wait();
    assert.equal(h.requests.length,1);
    assert.equal(JSON.parse(h.requests[0].body).barcode,'012345000058');
  }
});

test('on lookup failure, retries offer front photo or name search without double navigation',async()=>{
  for(const kind of ['photoFallback','search']){
    const h=fixture({fetch:async()=>{throw Error('offline');}}),scan=h.camera().props.onBarcodeScanned;
    assert.equal(h[kind](),undefined);
    scan(event);await wait();h.render();
    const action=h[kind]();assert.ok(action);
    action.props.onPress();action.props.onPress();h.render();
    scan(event);await wait();
    assert.equal(h.requests.length,2,'one automatic transport retry only');assert.equal(h.calls.length,1);
    const {pathname,params}=h.calls[0][1];
    assert.equal(pathname,kind==='search'?'/food-search':'/food-photo-capture');
    assert.equal(params.meal,'lunch');assert.equal(params.date,'2026-11-24');assert.equal(params.barcode,undefined);
    if(kind==='photoFallback'){assert.equal(params.type,'package_photo');assert.equal(params.openFrontCamera,'1');}
  }
});
