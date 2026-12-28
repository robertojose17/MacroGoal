import fs from 'node:fs/promises';
import path from 'node:path';
// Invoked only by the dedicated Partners Hosting workflow after Expo's export.
// Replacing dist does not mutate the source or the existing production deployment.
const root=process.cwd();
if(process.env.MG_PARTNERS_ALIAS!=='partners')throw new Error('Dedicated Partners alias required');
const destination=path.resolve(root,'dist');const tmp=path.resolve(root,'dist-partners-stage');
if(!await fs.stat(path.resolve(root,'public/partners/index.html')).then(x=>x.isFile()).catch(()=>false))throw new Error('Partner source missing');
await fs.rm(tmp,{recursive:true,force:true});await fs.mkdir(path.join(tmp,'partners'),{recursive:true});await fs.mkdir(path.join(tmp,'invite'),{recursive:true});
for(const f of ['index.html','partners.js','partners.css','download.html','download-v10.js','partners-v11-admin.js'])await fs.copyFile(path.resolve(root,'public/partners',f),path.join(tmp,'partners',f));
// Version the script URL so old browser/CDN caches cannot mix old assets with v8 HTML.
await fs.copyFile(path.resolve(root,'public/partners/partners.js'),path.join(tmp,'partners/partners-v10-install.js'));
await fs.copyFile(path.resolve(root,'public/partners/partners.css'),path.join(tmp,'partners/partners-v8-circle.css'));
await fs.copyFile(path.resolve(root,'public/invite/macro-goal-icon.png'),path.join(tmp,'invite/macro-goal-icon.png'));
await fs.writeFile(path.join(tmp,'index.html'),'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="0;url=/partners/index.html"><title>Macro Goal Partners</title><a href="/partners/index.html">Open Macro Goal Partners</a></html>');
await fs.writeFile(path.join(tmp,'robots.txt'),'User-agent: *\nDisallow: /\n');
await fs.rm(destination,{recursive:true,force:true});await fs.rename(tmp,destination);
console.log('Dedicated export: Partners portal only; no nutrition web bundle or native build');

