import assert from 'node:assert/strict';
import vm from 'node:vm';
import {build} from 'esbuild';
import {makeToken,parseToken,parsePlayReferrer,playUrl} from './install-token.mjs';
const code=(await build({entryPoints:['download.js'],bundle:true,write:false,format:'iife',define:{__MG_PUBLIC_KEY__:JSON.stringify('fixture-only')}})).outputFiles[0].text;
const slug='0123456789abcdef0123456789abcdef',click='00000000-0000-4000-8000-000000000001',token=makeToken(slug,click);
const sleep=()=>new Promise(r=>setTimeout(r,10));
let passed=0;
async function check(label,f){await f();console.log('PASS',label);passed++}
function fixture({ua='iPhone',lang='en',resolve=true,clickResult=true,copyResult=true,ref=slug}={}){
 const events=[],nav=[],calls=[],els=new Map();
 for(const i of ['title','subtitle','apple','google','notice','direct','status'])els.set(i,{textContent:'',hidden:false,handlers:{},addEventListener(event,fn){this.handlers[event]=fn}});
 els.get('notice').hidden=true;els.get('direct').hidden=true;
 const sandbox={document:{documentElement:{},getElementById:id=>els.get(id)},navigator:{userAgent:ua,language:lang,maxTouchPoints:0,clipboard:{writeText:t=>{events.push('copy:'+t);return copyResult?Promise.resolve():Promise.reject(Error('blocked'))}}},location:{search:'?ref='+encodeURIComponent(ref),replace:url=>nav.push(url)},crypto:{randomUUID:()=>click},URL,URLSearchParams,console,setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,30)),fetch:async(url,opts)=>{const name=url.split('/').pop();calls.push({name,payload:JSON.parse(opts.body),keepalive:opts.keepalive});events.push(name);return {ok:true,json:async()=>name==='partners_resolve_v1'?resolve:clickResult}}};
 vm.runInNewContext(code,sandbox);return{events,nav,calls,els,tap:async(id)=>els.get(id).handlers.click?.({preventDefault(){}})};
}
await check('opaque token strict parity and Android URL',()=>{assert.deepEqual(parseToken(token),{slug,click});assert.equal(parseToken(token+'x'),null);assert.equal(parseToken('password'),null);assert.equal(parsePlayReferrer(new URL(playUrl('https://play.google.com/store/apps/details?id=example',token)).searchParams.get('referrer')).click,click);assert.equal(parsePlayReferrer('mg_partner='+token+'&mg_partner='+token),null)});
await check('Android direct Play link from one verified recorded redirect, no signup or clipboard',async()=>{const f=fixture({ua:'Android'});await sleep();assert.equal(f.nav.length,1);assert.equal(new URL(f.nav[0]).hostname,'play.google.com');assert.equal(parsePlayReferrer(new URL(f.nav[0]).searchParams.get('referrer')).slug,slug);assert.deepEqual(f.calls.map(x=>x.name),['partners_click_v1']);assert.equal(f.calls[0].payload.p_platform,'PLAY_STORE');assert.equal(f.events.some(x=>x.startsWith('copy')),false)});
await check('Android invalid or unrecorded click still downloads, untracked',async()=>{for(const opts of [{ua:'Android',clickResult:false},{ua:'Android',ref:'bad'}]){const f=fixture(opts);await sleep();assert.equal(new URL(f.nav[0]).searchParams.has('referrer'),false)}});
await check('iPhone waits for intentional copy-and-download button, records click, navigates once',async()=>{const f=fixture();await sleep();assert.equal(f.nav.length,0);assert.equal(f.els.get('notice').hidden,false);assert.equal(f.els.get('google').hidden,true);await f.tap('apple');assert.equal(f.nav.length,1);assert.equal(new URL(f.nav[0]).hostname,'apps.apple.com');assert.equal(f.events[1],'copy:'+token);assert.equal(f.events[2],'partners_click_v1');assert.equal(f.calls[1].payload.p_platform,'APP_STORE');await f.tap('apple');assert.equal(f.nav.length,1)});
await check('blocked iPhone clipboard never blocks download',async()=>{const f=fixture({copyResult:false});await sleep();await f.tap('apple');assert.equal(f.nav.length,1)});
await check('closed or invalid referral leaves normal store links, no clipboard or click',async()=>{const f=fixture({resolve:false});await sleep();assert.equal(f.els.get('notice').hidden,true);assert.equal(f.els.get('direct').hidden,true);assert.equal(f.els.get('apple').handlers.click,undefined);assert.equal(f.calls.length,1)});
await check('desktop links both stores and Spanish instructions',async()=>{const f=fixture({ua:'Chrome Desktop',lang:'es'});await sleep();assert.equal(f.els.get('apple').hidden,false);assert.equal(f.els.get('google').hidden,false);assert.match(f.els.get('apple').textContent,/Copiar referido/);await f.tap('google');assert.equal(f.nav.length,1);assert.equal(new URL(f.nav[0]).hostname,'play.google.com')});
console.log(passed+' download flow tests passed');
