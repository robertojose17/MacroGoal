import {makeToken,playUrl} from './install-token.mjs';
const APPLE='https://apps.apple.com/us/app/macro-goal/id6755788871';
const GOOGLE='https://play.google.com/store/apps/details?id=com.robertojose.macrogoal';
const API='https://esgptfiofoaeguslgvcq.supabase.co/rest/v1/rpc/';
const el=id=>document.getElementById(id);
const es=(navigator.language||'').toLowerCase().startsWith('es');
if(es){document.documentElement.lang='es';el('title').textContent='Descarga Macro Goal';el('subtitle').textContent='Registra tus comidas y alcanza tus metas.';el('apple').textContent='Descargar para iPhone';el('google').textContent='Descargar para Android';el('notice').textContent='Copia un código de referido que puedes pegar opcionalmente al crear tu cuenta en Macro Goal.';el('direct').textContent='Continuar sin referido';}
const ua=navigator.userAgent||'';
const ios=/iPhone|iPad|iPod/i.test(ua)||(/Macintosh/i.test(ua)&&navigator.maxTouchPoints>1);
const android=/Android/i.test(ua);
const slug=new URLSearchParams(location.search).get('ref');let click=null;
try{click=crypto.randomUUID()}catch{}
const token=makeToken(slug,click);
const headers={'Content-Type':'application/json','apikey':__MG_PUBLIC_KEY__};
if(!__MG_PUBLIC_KEY__.startsWith('sb_publishable_'))headers.Authorization='Bearer '+__MG_PUBLIC_KEY__;
const request=(name,payload,keepalive=false)=>fetch(API+name,{method:'POST',headers,body:JSON.stringify(payload),credentials:'omit',keepalive,referrerPolicy:'no-referrer'}).then(async r=>r.ok&&await r.json()===true).catch(()=>false);
const bounded=(p,ms=900)=>Promise.race([p,new Promise(resolve=>setTimeout(()=>resolve(false),ms))]);
let handled=false;
function tracked(platform){
 return request('partners_click_v1',{p_slug:slug,p_click:click,p_platform:platform},true);
}
function go(url){location.replace(url);}
if(ios)el('google').hidden=true;
if(android)el('apple').hidden=true;
const valid=token&&!android?bounded(request('partners_resolve_v1',{slug_input:slug})):Promise.resolve(false);
if(android){
 // Direct Play redirect, without web signup. An unverified/missed referral never blocks store navigation.
 void (async()=>{if(handled)return;handled=true;const logged=token&&await bounded(tracked('PLAY_STORE'));go(logged?playUrl(GOOGLE,token):GOOGLE);})();
}
if(token){
 // Button is only activated for verified referrals; normal anchor remains immediately usable.
 void valid.then(ok=>{if(!ok||android)return;
 el('notice').hidden=false;el('direct').hidden=false;
 el('apple').textContent=es?'Copiar referido y descargar':'Copy referral & download';
 el('apple').addEventListener('click',async e=>{
  e.preventDefault();if(handled)return;handled=true;
  // WebKit requires this call directly within the user gesture, not after await.
  let copy=Promise.resolve(false);try{copy=Promise.resolve(navigator.clipboard.writeText(token)).then(()=>true,()=>false)}catch{}
  await bounded(Promise.all([copy,tracked('APP_STORE')]),950);go(APPLE);
 });
 el('google').addEventListener('click',async e=>{e.preventDefault();if(handled)return;handled=true;const logged=await bounded(tracked('PLAY_STORE'));go(logged?playUrl(GOOGLE,token):GOOGLE)});
 });
}
