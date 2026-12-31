// Isolated marketing Hosting export. Does not modify source or production deploy.
// The workflow is branch-scoped and has alias: website, prod: false.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
if(process.env.MG_MARKETING_ALIAS!=='website')throw new Error('Dedicated website alias required');
const root=process.cwd(), src=path.join(root,'marketing-web','public'), dist=path.join(root,'dist');
const target='https://macro-goal--website.expo.app';
execFileSync(process.execPath,['--test','marketing-web/tests/recovery.test.mjs'],{cwd:root,stdio:'inherit'});
const entries=['index.html','es/index.html','guides/macro-tracker.html','es/guias/contador-macros.html','assets/site.css','robots.txt','sitemap.xml','app-ads.txt','google9618456e332066bc.html','reset-password.html','assets/reset-password.css','assets/recovery-core.mjs','assets/reset-password.mjs'];
const html=['index.html','es/index.html','guides/macro-tracker.html','es/guias/contador-macros.html'];
const storeLinks=['https://apps.apple.com/us/app/macro-goal/id6755788871','https://play.google.com/store/apps/details?id=com.robertojose.macrogoal'];
const icon=path.join(root,'public','invite','macro-goal-icon.png');
const read=async p=>{const st=await fs.lstat(p);assert(st.isFile()&&!st.isSymbolicLink(), 'Not regular file: '+p);return fs.readFile(p)};
const inputs=new Map();for(const rel of entries)inputs.set(rel,await read(path.join(src,rel)));
const logo=await read(icon);assert(logo.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'Expected PNG');
assert(logo.length<1024*1024,'Unexpected logo size');
for(const rel of html){
 const text=inputs.get(rel).toString('utf8');
 const route=rel==='index.html'?'/':'/'+rel;
 assert(text.includes('<link rel="canonical" href="'+target+route+'"'), 'Canonical mismatch '+rel);
 assert((text.match(/<h1>/g)||[]).length===1,'Missing unique title '+rel);
 assert(storeLinks.every(url=>text.includes('href="'+url+'"')),'Store link mismatch '+rel);
 assert((text.match(/<script\b/g)||[]).length===1&&text.includes('<script type="application/ld+json">'),'Nonstatic content '+rel);
 assert(!/<(?:iframe|form|object|embed)\b/i.test(text),'Unexpected embedded/interactive content '+rel);
 const data=JSON.parse(text.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1]);assert(data['@type']==='SoftwareApplication'&&data.url===target+'/'&&data.installUrl.every((url,i)=>url===storeLinks[i]),'Bad structured data');
}
assert(inputs.get('robots.txt').toString('utf8')==='User-agent: *\nAllow: /\nSitemap: '+target+'/sitemap.xml\n');
assert(html.every(rel=>inputs.get('sitemap.xml').toString('utf8').includes('<loc>'+target+(rel==='index.html'?'/':'/'+rel)+'</loc>')));
assert(inputs.get('app-ads.txt').equals(Buffer.from("google.com, pub-5592015069000241, DIRECT, f08c47fec0942fa0\n",'utf8')),'Authorized seller text mismatch');
assert(inputs.get('google9618456e332066bc.html').equals(Buffer.from("google-site-verification: google9618456e332066bc.html",'utf8')),'Google verification file mismatch');
const recoveryPage=inputs.get('reset-password.html').toString('utf8');
assert(recoveryPage.includes('noindex,nofollow,noarchive')&&recoveryPage.includes('no-referrer')&&recoveryPage.includes("form-action 'none'")&&recoveryPage.includes('fieldset id="fields" disabled'),'Recovery document safety');
assert(!inputs.get('sitemap.xml').toString('utf8').includes('reset-password'),'Recovery route must stay out of sitemap');
assert(!inputs.get('assets/reset-password.mjs').toString('utf8').match(/localStorage|sessionStorage|console\.|document\.cookie|innerHTML/),'Unexpected persistence or telemetry');
if(process.argv.includes('--validate-only')){console.log('PASS: four HTML pages, crawler assets, store links, logo, app-ads.txt, Google ownership file, private recovery page');process.exit(0);}
const stage=await fs.mkdtemp(path.join(root,'dist-marketing-stage-'));
try{
 for(const [rel,body] of inputs){const p=path.join(stage,rel);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,body)}
 await fs.writeFile(path.join(stage,'assets','macro-goal-icon.png'),logo);
 // Fail before touching disposable export if any generated asset differs.
 for(const [rel,body] of [...inputs,['assets/macro-goal-icon.png',logo]]){
  assert((await fs.readFile(path.join(stage,rel))).equals(body),'Stage mismatch '+rel)
 }
 const existing=await fs.lstat(dist).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
 if(existing)assert(existing.isDirectory()&&!existing.isSymbolicLink(),'Expected disposable Expo export directory');
 if(existing)await fs.rm(dist,{recursive:true,force:true});
 await fs.rename(stage,dist);
 console.log('Isolated website static export; 14 files only; public marketing plus isolated recovery route; no Expo app, partner portal, API routes, source maps or native build');
 for(const [rel,body] of [...inputs,['assets/macro-goal-icon.png',logo]])console.log(crypto.createHash('sha256').update(body).digest('hex'),rel);
}catch(e){await fs.rm(stage,{recursive:true,force:true});throw e}
