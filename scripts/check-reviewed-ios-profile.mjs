import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export const requiredFlags=[
 'EXPO_PUBLIC_REVIEWED_ONBOARDING_PLAN',
 'EXPO_PUBLIC_REVIEWED_PLAN_SETUP_READ',
 'EXPO_PUBLIC_REVIEWED_PLAN_CALENDAR',
 'EXPO_PUBLIC_REVIEWED_GROCERY',
 'EXPO_PUBLIC_REVIEWED_PLANNING_CREATE',
 'EXPO_PUBLIC_REVIEWED_PRO_TEMPLATES',
];
export const productionHost='esgptfiofoaeguslgvcq.supabase.co';

// Scope: checked-in EAS profiles, not the actual remote EAS environment.
export function repoProfileStatus(eas,profile){
 const env={};
 const seen=new Set();
 function collect(name){
  if(seen.has(name))throw Error('Cyclic EAS profile inheritance');
  seen.add(name);
  if(!Object.hasOwn(eas?.build??{},name))throw Error('Unknown EAS profile');
  const row=eas.build[name];
  if(row.extends)collect(row.extends);
  Object.assign(env,row.env,row.ios?.env);
 }
 collect(profile);
 return requiredFlags.filter(flag=>env[flag]!=='true');
}

// Requires an independently captured resolved environment allowlist, not a copy
// of eas.json or an assertion based on the fact that an old app compiled.
export function resolvedEnvironmentStatus(values){
 const missing=requiredFlags.filter(flag=>values?.[flag]!=='true');
 let hostMatches=false;
 try{
  const url=new URL(values?.EXPO_PUBLIC_SUPABASE_URL);
  hostMatches=url.origin==='https://'+productionHost&&!url.username&&!url.password&&
    url.pathname==='/'&&!url.hash&&!url.search;
 }catch{/* Must attest actual host explicitly; no inferred fallback. */}
 return {missing,hostMatches};
}

export function preflight({eas,profile,resolved}){
 const repoMissing=repoProfileStatus(eas,profile);
 const environment=resolved===undefined?null:resolvedEnvironmentStatus(resolved);
 return {profile,repoMissing,environment,
  configOnlyPassed:!!environment&&!repoMissing.length&&!environment.missing.length&&environment.hostMatches,
  // Separate gates: these cannot be verified by a local CLI that reads configs.
  deploymentVerified:false,deviceVerified:false,readyForBuild:false};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [profile,resolvedFile,extra]=process.argv.slice(2);
  if(!profile||extra)throw Error('Usage: node scripts/check-reviewed-ios-profile.mjs PROFILE [resolved-allowlist.json]');
  const eas=JSON.parse(readFileSync(new URL('../eas.json',import.meta.url),'utf8'));
  const resolved=resolvedFile===undefined?undefined:JSON.parse(readFileSync(resolvedFile,'utf8'));
  const result=preflight({eas,profile,resolved});
  console.log(JSON.stringify(result,null,2));
  if(!result.configOnlyPassed)process.exitCode=1;
 }catch{
  console.error('Could not verify profile configuration. Check the profile name and allowlist JSON.');
  process.exitCode=1;
 }
}
