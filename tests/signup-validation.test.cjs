const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'app/auth/signup.tsx'),'utf8');
const utility = fs.readFileSync(path.join(root,'utils/signupValidation.ts'),'utf8');
const exported = {};
new Function('exports',ts.transpileModule(utility,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(exported);
const { normalizeSignupEmail, signupEmailLooksPlausible, signupFailureClass } = exported;
const handler = source.slice(source.indexOf('  const handleSignUp = async () => {'),source.indexOf('  const handleConfirmPasswordFocus = '));
const factory = ts.transpileModule(handler,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(overrides={}){
 const calls=[], alert=[], changes=[];
 const authInFlight={current:false};
 const deps={...exported,name:'Test',email:'  Test+One@EXAMPLE.COM  ',password:'123456',confirmPassword:'123456',
 authInFlight,setEmailIssue:v=>changes.push(['email',v]),emailInputRef:{current:{focus:()=>changes.push(['focus'])}},setLoading:v=>changes.push(['loading',v]),
 console:{log(){},warn(){},error(){}},t:(s,args)=>args?[s,args]:s,Alert:{alert:(...args)=>alert.push(args)},
 trackOnboardingEvent:e=>calls.push(['event',e]),trackEvent:async e=>calls.push(['event',e]),
 supabase:{auth:{signUp:async args=>{calls.push(['signup',args]);return {data:{user:{id:'fixture'},session:null},error:null}}}},
 authEntryDeadline:async p=>p,Linking:{createURL:p=>'macrogoal://'+p},Platform:{OS:'ios'},partnerToken:null,androidToken:{current:null},
 queueNewSignupPartner:async(...args)=>calls.push(['partner',...args]),getAndroidPartnerToken:async()=>null,router:{replace:x=>calls.push(['navigate',x])},...overrides};
 const run=new Function(...Object.keys(deps),factory+'\nreturn handleSignUp();')(...Object.values(deps));
 return {run,calls,alert,changes};
}
test('normalizes once, preserves plus addressing and delegates unusual domains to Auth',()=>{
 assert.equal(normalizeSignupEmail('  Foo+test@Example.COM   '),'foo+test@example.com');
 for(const x of ['a+b@example.com','a@local','"quoted@part"@example.com'])assert.equal(signupEmailLooksPlausible(x),true);
});
test('rejects clear local mistakes without a network request and focuses email',async()=>{
 for(const email of ['   ','name','@example.com','name@','a@@b','name @example.com','a@ex ample.com']){
  const f=fixture({email});await f.run;
  assert.deepEqual(f.calls,[['event','auth_signup_attempted']]);assert.deepEqual(f.changes,[['email',true],['focus']]);assert.equal(f.alert.length,0);
 }
});
test('password validation still prevents submission',async()=>{
 const f=fixture({password:'123456',confirmPassword:'other'});await f.run;assert.equal(f.calls.filter(c=>c[0]==='signup').length,0);assert.equal(f.alert[0][1],'auth.passwordsDoNotMatch');
});
test('valid email and verification redirect are unchanged, confirmation uses normalized address',async()=>{
 const f=fixture();await f.run;
 const call=f.calls.find(c=>c[0]==='signup');assert.equal(call[1].email,'test+one@example.com');assert.equal(call[1].options.emailRedirectTo,'macrogoal:///auth/verify');
 assert.equal(f.alert[0][0],'auth.checkYourEmailTitle');assert.deepEqual(f.alert[0][1],['auth.checkYourEmailBody',{email:'test+one@example.com'}]);f.alert[0][2][0].onPress();assert.ok(f.calls.some(c=>c[0]==='navigate'&&c[1]==='/auth/login'));
});
test('structured validation failure gives neutral hint, not email-specific account existence',async()=>{
 const f=fixture({supabase:{auth:{signUp:async()=>({data:null,error:{code:'validation_failed',message:'private'}})}}});await f.run;
 assert.equal(f.alert[0][1],'auth.signupReviewFields');assert.ok(!f.changes.some(c=>c[0]==='focus'));assert.equal(signupFailureClass({message:'Unable to validate email address'}),'other');
});
test('timeout preserves original taking-longer copy and no automatic retry',async()=>{
 const f=fixture({authEntryDeadline:async p=>{await p;return null}});await f.run;
 assert.equal(f.calls.filter(c=>c[0]==='signup').length,1);assert.equal(f.alert[0][0],'auth.signUpFailed');assert.equal(f.alert[0][1][0],'auth.signUpTakingLonger');
});
test('other provider failure stays generic and no raw error message displayed',async()=>{
 const f=fixture({supabase:{auth:{signUp:async()=>({data:null,error:{code:'over_request_rate_limit',message:'private'}})}}});await f.run;assert.equal(f.alert[0][1],'auth.failedToCreateAccount');
});
test('native signup screen contains inline accessibility hint and only clears email issue',()=>{
 assert.match(source,/ref=\{emailInputRef\}/);assert.match(source,/accessibilityLiveRegion="polite"/);assert.match(source,/setEmail\(value\); setEmailIssue\(false\)/);assert.doesNotMatch(source,/console\.error\('\[SignUp\] Auth error:', authError/);
 const checked=ts.transpileModule(source,{reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}});
 assert.equal(checked.diagnostics.length,0);
});
