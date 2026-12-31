import {readRecoveryHash,recoveryController,authRequester} from './recovery-core.mjs';
const BASE='https://esgptfiofoaeguslgvcq.supabase.co/auth/v1';
const KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVzZ3B0ZmlvZm9hZWd1c2xndmNxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjM1NDI4NjcsImV4cCI6MjA3OTExODg2N30.iC4P3lp4fJHLsYNWBwHwFwGP-WZuJONETOYd2q1lQWA';
const translations={
 en:{title:'Reset your password',intro:'Choose a new password for your Macro Goal account.',email:'Email on your Macro Goal account',email_invalid:'Enter a valid email address.',email_mismatch:'This link does not match that email address. Request a new link from Macro Goal.',password:'New password',confirm:'Confirm new password',hint:'Use at least 8 characters. A strong, unique password is best.',submit:'Change password',working:'Updating your password…',ready:'',invalid:'This link is missing, expired, or already used. Open Macro Goal and tap Forgot Password to request a new one.',verify_uncertain:'We could not confirm your link. Open Macro Goal and request a new password reset email.',update_uncertain:'We could not confirm the change. Try signing in with your new password. If it does not work, request a fresh link.',password_length:'Use at least 8 characters and no more than 72 bytes.',password_mismatch:'Your passwords do not match.',password_rejected:'Your new password does not meet the security requirements. Try a stronger, different password.',rate_limit:'Too many attempts. Wait a few minutes and request a new link.',rate_limit_retry:'Too many attempts. Wait a few minutes, then try again.',success:'Your password has been changed.',after:'Return to the Macro Goal app and sign in with your new password.',support:'Need help? Contact support.',language:'Español',languageLabel:'Change language'},
 es:{title:'Restablece tu contraseña',intro:'Elige una contraseña nueva para tu cuenta de Macro Goal.',email:'Correo de tu cuenta de Macro Goal',email_invalid:'Escribe un correo electrónico válido.',email_mismatch:'El enlace no corresponde a ese correo. Solicita otro enlace desde Macro Goal.',password:'Nueva contraseña',confirm:'Confirma la contraseña nueva',hint:'Usa al menos 8 caracteres. Elige una contraseña segura y única.',submit:'Cambiar contraseña',working:'Actualizando tu contraseña…',ready:'',invalid:'El enlace no es válido, ha caducado o ya fue utilizado. Abre Macro Goal y toca Forgot Password para solicitar uno nuevo.',verify_uncertain:'No pudimos verificar el enlace. Abre Macro Goal y solicita otro correo de recuperación.',update_uncertain:'No pudimos confirmar el cambio. Intenta iniciar sesión con tu nueva contraseña. Si no funciona, solicita otro enlace.',password_length:'Usa al menos 8 caracteres y un máximo de 72 bytes.',password_mismatch:'Las contraseñas no coinciden.',password_rejected:'La contraseña no cumple los requisitos de seguridad. Prueba con otra más segura.',rate_limit:'Demasiados intentos. Espera unos minutos y solicita un enlace nuevo.',rate_limit_retry:'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.',success:'Tu contraseña ha sido cambiada.',after:'Regresa a Macro Goal e inicia sesión con tu nueva contraseña.',support:'¿Necesitas ayuda? Contacta a soporte.',language:'English',languageLabel:'Cambiar idioma'}
};
const el=id=>document.getElementById(id);
let lang=navigator.language?.toLowerCase().startsWith('es')?'es':'en';
let token=readRecoveryHash(location.hash);
// Strip secrets before doing anything else (including an API request), never use query params.
try { history.replaceState(null,'',location.pathname); } catch {token=null;}
if(window.top!==window.self)token=null;
const flow=recoveryController({tokenHash:token,request:authRequester({base:BASE,key:KEY})});
let state=token?'ready':'invalid';token=null;
let working=false;
const terminal=new Set(['invalid','verify_uncertain','update_uncertain','rate_limit','email_mismatch','success']);
function render(){
 const t=translations[lang];document.documentElement.lang=lang;document.title=t.title+' | Macro Goal';
 for(const [id,key] of [['title','title'],['intro','intro'],['email-label','email'],['password-label','password'],['confirm-label','confirm'],['hint','hint'],['submit','submit'],['support','support'],['language','language']])el(id).textContent=t[key];
 el('language').setAttribute('aria-label',t.languageLabel);
 el('notice').textContent=t[working?'working':state]||'';
 el('reset').hidden=terminal.has(state);el('fields').disabled=working||terminal.has(state);
 el('after').hidden=state!=='success';el('after').textContent=state==='success'?t.after:'';
 if(terminal.has(state)){el('password').value='';el('confirm').value='';}
}
el('language').addEventListener('click',()=>{lang=lang==='en'?'es':'en';render();});
el('reset').addEventListener('submit',async event=>{
 event.preventDefault();if(working||terminal.has(state))return;
 working=true;render();
 try {const result=await flow.submit(el('email').value,el('password').value,el('confirm').value);state=result==='busy'?'ready':result;}
 catch {state='update_uncertain';flow.discard();}
 finally{working=false;render();}
});
window.addEventListener('pagehide',()=>{flow.discard();el('email').value='';el('password').value='';el('confirm').value='';state='invalid';render();});
render();
