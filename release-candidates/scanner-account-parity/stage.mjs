import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
// Stage only index changes from exact deployed packages, preserving every other file.
const [current,output]=process.argv.slice(2);
if(!current || !output)throw Error('usage: node stage.mjs <live package root> <staged index directory>');
const lookup='lookup-barcode',vision='vision-nutrition-extract';
const specs={
 [lookup]:{digest:'d8bcba9424278bd16630fa0429b567a59af9dac2462488e0e7c1dafc244e3c49',start:'        // Require the strict scanner marker and observed native build',end:') betaUserId=data.user.id;',replacement:"        // Capability markers select a compatible response, not an account or subscription.\n        if(!error&&data?.user?.id&&data.user.is_anonymous!==true) betaUserId=data.user.id;"},
 [vision]:{digest:'59f3374cb52eaefba81ce85d6c2747de18a644fbbf346cead1667cfa3d89555d',start:'  // Native build is a rollout selector',end:'  const useCurrentPublishedPanel=is634||confirmOnSelection;',replacement:`  // The capability marker permits the matching request/response shape. It does not
  // grant a subscription, prove label identity or authorize a shared catalog write.
  const scanBeta=body.scan_beta_633==='v1'&&userData.user.is_anonymous!==true;
  const confirmOnSelection=scanBeta&&body.confirm_catalog_v1==='v1';
  const useCurrentPublishedPanel=scanBeta;`},
};
await mkdir(output,{recursive:true});
for(const [name,spec] of Object.entries(specs)){
 const s=await readFile(join(current,name,'index.ts'),'utf8');
 if(createHash('sha256').update(s).digest('hex')!==spec.digest)throw Error('Different deployed index: '+name);
 const a=s.indexOf(spec.start),end=s.indexOf(spec.end,a);
 if(a<0||end<0)throw Error('Missing gate: '+name);
 let x=s.slice(0,a)+spec.replacement+s.slice(end+spec.end.length);
 if(name===lookup)x=x.replace(/const measuredReview=confirmCatalog&&betaUserId==='[a-f0-9-]{36}';/,"const measuredReview=confirmCatalog&&!!betaUserId;");
 if(x===s||/const is634|const measuredReview=confirmCatalog&&betaUserId===/.test(x))throw Error('Old gate remains: '+name);
 await writeFile(join(output,name+'.new.ts'),x);
}
