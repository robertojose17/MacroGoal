const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),assert=require('node:assert/strict'),test=require('node:test');
const p=process.env.SCANNER_CANDIDATE??__dirname;
const barcode='0194346693221',fixture={name:'Test almond beverage',label:'1 cup (240 mL)',ml:240};
const flags={review_capability:'label_confirmation_v1',strict_scan:'v1',scan_beta_633:'v1',volume_scan:'v1',confirm_catalog_v1:'v1'};
function prepare(name,customers,opts={}){
 let handle, seenAuth=[];
 const db={auth:{getUser:async token=>{seenAuth.push(token);const user=customers[token];return user?{data:{user},error:null}:{data:{user:null},error:Error('invalid session')};}},
 from(table){
   if(table==='food_items')return {select:()=>({in:()=>({is:()=>({limit:async()=>({data:opts.missing?[]:[{id:'fixture'}]})})})})};
   if(table==='scanned_volume_catalog_v1')return {select:()=>({eq:()=>({maybeSingle:async()=>({data:opts.missing?null:{portion:fixture}})})})};
   throw Error(table);
 },rpc:async name=>({data:name==='package_photo_account_enabled_v1'})};
 const modules={
   createClient:()=>db,usableWeightRecord:()=>!!opts.complete,barcodeCandidates:b=>[b],validBarcode:b=>b===barcode,volumeKey:b=>b,findExactOffProduct:async()=>({status:'missing'}),
   scheduleCachedNutrition:()=>{},refreshCachedSelection:async()=>{},decorateCatalogScanItem:r=>r,
   isUnboundPackageAction:a=>a==='recovery_package_front',
   preserveExistingImageVerified:true,
   handleRecovery:(_,d)=>({route:'standard',enabled:d.enabled}),
   handleUnboundPackage:(_,d)=>({route:'package',enabled:d.enabled}),
   createReceiptFetch:()=>{},persistBetaReceipt:()=>{},createBetaReceiptFetch:()=>{},persistRecoveryReceipt:()=>{},
 };
 const filename=path.join(p,name+'.new.ts'),source=fs.readFileSync(filename,'utf8');
 const out=ts.transpileModule(source,{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
 assert.deepEqual(out.diagnostics,[]);
 const context={Response,Request,URL,AbortSignal,AbortController,setTimeout,clearTimeout,console:{info(){},warn(){},log(){},error(){}},exports:{},
  require:(m)=>m.endsWith('recovery-beta633.ts')?{handleRecovery:(_,d)=>({route:'advanced',enabled:d.enabled,published:typeof d.readPublishedVolume==='function'})}:modules,
  Deno:{env:{get:k=>k==='BARCODE_RECOVERY_ENABLED'?'true':k},serve:f=>{handle=f;}}};
 vm.runInNewContext(out.outputText,context,{filename});
 assert.equal(typeof handle,'function');
 return async (body,token,ua='MacroGoal/645 CFNetwork/3896.200.61 Darwin/27.2.0')=>{
   const res=await handle(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify(body),headers:{'user-agent':ua,...(token?{Authorization:'Bearer '+token}:{})}}));
   return [res.status,await res.json()];
 };
}
const accounts={free:{id:'free-owner',is_anonymous:false},premium:{id:'paid-owner',is_anonymous:false},another:{id:'second-normal-account',is_anonymous:false},guest:{id:'guest',is_anonymous:true}};
test('actual lookup returns the same measured result to two ordinary accounts and a Premium account, without using user-agent',async()=>{
 const run=prepare('lookup-barcode',accounts);
 const root={barcode,...flags};
 const outcomes=await Promise.all([run(root,'free'),run(root,'premium'),run(root,'another','MacroGoal/645 platform fixture')]);
 assert.deepEqual(outcomes,[1,2,3].map(()=>[200,{found:true,source:'volume_catalog',volume:fixture,barcode}]));
});
test('actual lookup preserves the normal response shape for older, anonymous, expired and missing sessions',async()=>{
 const run=prepare('lookup-barcode',accounts);
 for(const [body,token] of [[{barcode,review_capability:flags.review_capability},'free'],[{barcode,...flags},'guest'],[{barcode,...flags},'invalid'],[{barcode,...flags},null]]){
   assert.deepEqual(await run(body,token),[200,{found:true,item:{id:'fixture'},source:'supabase'}]);
 }
});
test('actual recovery dispatcher sends equal supported requests to the advanced verification route, regardless of plan/account',async()=>{
 const run=prepare('vision-nutrition-extract',accounts);
 for(const token of ['free','premium','another']) {
   const body={action:'recovery_confirm_volume',...flags};
   assert.deepEqual(await run(body,token),[200,{route:'advanced',enabled:true,published:true}]);
 }
 assert.equal((await run({action:'recovery_confirm_volume',...flags},'guest'))[0],400);
 assert.equal((await run({action:'recovery_confirm_volume',...flags},null))[0],401);
 assert.equal((await run({action:'recovery_confirm_volume',...flags},'invalid'))[0],401);
});
test('legacy correction and private package-photo dispatch preserve their separate existing contracts',async()=>{
 const run=prepare('vision-nutrition-extract',accounts);
 assert.deepEqual(await run({action:'recovery_discover'},'free'),[200,{route:'standard',enabled:true}]);
 assert.deepEqual(await run({action:'recovery_package_front',...flags},'free'),[200,{route:'package',enabled:true}]);
});

test('complete cached row and verified miss give identical results for ordinary and Premium capable users',async()=>{
 const complete=prepare('lookup-barcode',accounts,{complete:true});
 const missing=prepare('lookup-barcode',accounts,{missing:true});
 for(const token of ['free','premium','another']){
   assert.deepEqual(await complete({barcode,...flags},token),[200,{found:true,item:{id:'fixture'},source:'supabase'}]);
   const [status,body]=await missing({barcode,...flags},token);
   assert.equal(status,200);assert.equal(body.found,false);assert.equal(body.lookup_outcome,'confirmed_missing');
 }
});
