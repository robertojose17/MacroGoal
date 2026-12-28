import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const here=fileURLToPath(new URL('.',import.meta.url));
const env=Object.fromEntries(readFileSync(new URL('../.env',import.meta.url),'utf8').split(/\r?\n/).filter(x=>x.includes('=')).map(x=>{const i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1).trim().replace(/^['"]|['"]$/g,'')]}));
const key=process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY||env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const url=process.env.EXPO_PUBLIC_SUPABASE_URL||env.EXPO_PUBLIC_SUPABASE_URL;
if(url!=='https://esgptfiofoaeguslgvcq.supabase.co'||!key||key.startsWith('sb_secret_'))throw new Error('Expected production public credential');
if(!key.startsWith('sb_publishable_')){const role=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString()).role;if(role!=='anon')throw new Error('Expected anonymous public JWT');}
await build({entryPoints:[here+'portal.js'],outfile:here+'../public/partners/partners-v11-admin.js',bundle:true,minify:true,platform:'browser',target:['es2020'],define:{__MG_PUBLIC_KEY__:JSON.stringify(key)},legalComments:'inline'});
await build({entryPoints:[here+'download.js'],outfile:here+'../public/partners/download-v10.js',bundle:true,minify:true,platform:'browser',target:['es2020'],define:{__MG_PUBLIC_KEY__:JSON.stringify(key)},legalComments:'inline'});
console.log('Partner web and download bundles compiled');

