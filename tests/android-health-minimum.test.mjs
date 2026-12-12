import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source=fs.readFileSync(new URL('../utils/healthKit.ts',import.meta.url),'utf8');
function wrapper({available=true,grant=true,throwSheet=false,lateGrant=false}={}){
 const calls=[],alerts=[];let granted=0;
 const sdk={SdkAvailabilityStatus:{SDK_AVAILABLE:3,SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED:2},
   getSdkStatus:async()=>available?3:2,initialize:async()=>true,
   getGrantedPermissions:async()=>lateGrant && granted++ > 0 ? [{recordType:'Steps',accessType:'read'}] : [],
   requestPermission:async permissions=>{calls.push(permissions);if(throwSheet)throw Error('permission dialog unavailable');return grant?permissions:[];},
   openHealthConnectSettings:()=>{calls.push('openHealthConnectSettings');}};
 const exports={};const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 vm.runInNewContext(code,{exports,console:{log(){},warn(){}},require(name){if(name==='react-native')return {Platform:{OS:'android'},Alert:{alert(...args){alerts.push(args);}},Linking:{openURL:async url=>{calls.push(url);}}};if(name==='@/lib/i18n')return {default:{t:key=>key}};if(name==='./healthConnectSteps.mjs')return {readAndroidSteps:async()=>({available:true,permission:'granted',steps:1234})};if(name==='react-native-health-connect'){calls.push('sdk');return sdk;}throw Error('Unexpected dependency '+name);}});
 return {api:exports,calls,alerts};
}
test('retired Android metrics stay unavailable even before any permission lookup',async()=>{
 const {api,calls}=wrapper();
 for(const name of ['getActiveCaloriesForDate','getDistanceMilesForDate','getFlightsClimbedForDate']){
 const result=await api[name](new Date());assert.equal(result.available,false);assert.equal(result.value,null);assert.equal(result.permission,'denied');
 }assert.deepEqual(calls,[]);
});
test('all-health entry point requests only Steps through working Android permission path',async()=>{
 const {api,calls}=wrapper();assert.equal(await api.requestAllHealthPermissions(),'granted');
 const requests=calls.filter(Array.isArray);assert.equal(requests.length,1);assert.equal(requests[0].length,1);assert.equal(requests[0][0].recordType,'Steps');assert.equal(requests[0][0].accessType,'read');
 assert.equal((await api.getTodaySteps()).steps,1234);
});
test('Android config keeps Health Connect integration and Steps/activity while excluding unused scopes',()=>{
 const config=JSON.parse(fs.readFileSync(new URL('../app.json',import.meta.url),'utf8')).expo;
 assert.ok(config.plugins.includes('expo-health-connect'));assert.ok(config.android.permissions.includes('android.permission.ACTIVITY_RECOGNITION'));
 assert.deepEqual(config.android.permissions.filter(p=>p.startsWith('android.permission.health.')),['android.permission.health.READ_STEPS']);
});

test('Android denial offers the native Health Connect settings action without granting extra scope',async()=>{
 const {api,calls,alerts}=wrapper({grant:false,throwSheet:true});
 assert.equal(await api.requestStepsPermission(),'denied');
 assert.equal(alerts.length,1);
 const open=alerts[0][2].find(x=>x.text==='androidSteps.openSettings');
 open.onPress();
 await Promise.resolve();
 assert.ok(calls.includes('openHealthConnectSettings'));
});
test('Android availability recovery does not request permission when the provider must be updated',async()=>{
 const {api,calls,alerts}=wrapper({available:false});
 assert.equal(await api.requestStepsPermission(),'denied');
 assert.equal(calls.filter(Array.isArray).length,0);
 assert.equal(alerts[0][1],'androidSteps.installHelp');
 alerts[0][2].find(x=>x.text==='androidSteps.install').onPress();
 assert.ok(calls.some(x=>typeof x==='string'&&x.includes('com.google.android.apps.healthdata')));
});
test('Android rechecks system permission if the returned selection is empty',async()=>{
 const {api,alerts}=wrapper({grant:false,lateGrant:true});
 assert.equal(await api.requestStepsPermission(),'granted');
 assert.deepEqual(alerts,[]);
});
