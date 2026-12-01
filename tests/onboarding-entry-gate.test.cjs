const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const x={};new Function('exports',ts.transpileModule(fs.readFileSync('features/onboarding/entryGate.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(x);
const {establishOnboardingProfile:ensure,mayOpenTabs}=x;
test('only matching verified owner enters, never incomplete or lookup failure',()=>{
 for(const state of ['incomplete','checking','unavailable','unauthenticated'])assert.equal(mayOpenTabs('one',{owner:'one',state}),false);
 assert.equal(mayOpenTabs(null,{owner:null,state:'verified'}),false);
 assert.equal(mayOpenTabs('one',{owner:'two',state:'verified'}),false);assert.equal(mayOpenTabs('one',{owner:'one',state:'verified'}),true);
});
test('repair missing owner profile and verify authoritative read even when writes have ambiguous responses',async()=>{
 let calls=0;const found={id:'one'};
 assert.deepEqual(await ensure('one',async()=>({data:++calls===1?null:found,error:null}),async()=>{throw Error('timeout')},()=>true),found);
 assert.equal(calls,2);
 await assert.rejects(ensure('one',async()=>({data:null,error:'offline'}),()=>assert.fail('No creation on reads that fail'),()=>true));
 await assert.rejects(ensure('one',async()=>({data:{id:'two'},error:null}),()=>assert.fail('No creation on mismatched owner'),()=>true));
});
test('an auth switch stops provisioning or readback results from routing another account',async()=>{
 let current=true;await assert.rejects(ensure('one',async()=>({data:null,error:null}),async()=>{current=false; return {data:true,error:null}},()=>current));
});
test('entry points bind the shared tabs and date picker without raw dates',()=>{
 const root=fs.readFileSync('app/_layout.tsx','utf8'),tabs=fs.readFileSync('app/(tabs)/_layout.tsx','utf8'),screen=fs.readFileSync('app/onboarding/complete.tsx','utf8');
 assert.match(tabs,/if \(!mayOpenTabs\(owner,gate\)\)/);assert.match(root,/if \(!data \|\| !mayOpenTabs/);
 assert.match(screen,/<OnboardingBirthCalendar value=\{dateOfBirth\} today=\{today\}/);
 assert.doesNotMatch(screen,/onChangeText=\{setDateOfBirth\}/);
});
test('web, iOS and Android profile edit an exact date only, without old numeric age writes',()=>{
 for(const path of ['app/settings.tsx','app/settings.ios.tsx','app/settings.android.tsx']){
   const src=fs.readFileSync(path,'utf8');
   assert.match(src,/<OnboardingBirthCalendar value=\{user.date_of_birth/);
   assert.match(src,/saveProfilePatch\(\{date_of_birth:date\}/);
   assert.match(src,/endsWith\('-01-01'\)/);
   assert.match(src,/result\.data\.date_of_birth !== patch\.date_of_birth/);
   assert.doesNotMatch(src,/openEditModal\('age'\)|editingField === 'age'/);
 }
});
