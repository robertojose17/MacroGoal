import {rules14PreviewFromSource} from '../../../../../release-candidates/tdee-adaptive-review/rules14Preview.ts';
import {parseObservationContext} from '../observed-program/snapshot.ts';
export const attentionHeaders={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'GET,OPTIONS'};
type Ports={authenticate(token:string):Promise<string|null>;prepare?(authorization:string):Promise<void>;context(authorization:string):Promise<unknown>;source(owner:string):Promise<unknown>;now?():number};
export function createRules14PreviewHandler(p:Ports){return async(req:Request)=>{
 const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:attentionHeaders});
 if(req.method==='OPTIONS')return new Response('ok',{headers:attentionHeaders});
 if(req.method!=='GET')return reply(405,{error:'method_not_allowed'});
 const q=new URL(req.url).searchParams;
 // Native GET adds a millisecond cache-buster. It is not request data.
 const cacheBusters=q.getAll('_');
 if(cacheBusters.length===1&&/^[0-9]{13}$/.test(cacheBusters[0]))q.delete('_');
 if(q.getAll('mode').length!==1||q.get('mode')!=='rules14-preview-v1'||[...q.keys()].some(k=>k!=='mode'))return reply(400,{error:'invalid_request'});
 const authorization=req.headers.get('authorization')??'',token=authorization.match(/^Bearer (\S+)$/i)?.[1];if(!token)return reply(401,{error:'authentication_required'});
 try{
  const owner=await p.authenticate(token);if(!owner)return reply(401,{error:'authentication_required'});
  let before=parseObservationContext(await p.context(authorization),owner);
  if(before.analysisMode!=='automatic-v1')return reply(503,{error:'automatic_analysis_unavailable'});
  // Existing finite SQL Premium proof is sufficient for a display read. Free or
  // unknown must still be resolved by common authority (which can update its cache).
  if(p.prepare&&(!before.premium||(before.accessValidUntil??0)<=(p.now?.()??Date.now()))){
   await p.prepare(authorization);
   before=parseObservationContext(await p.context(authorization),owner);
   if(before.analysisMode!=='automatic-v1')return reply(503,{error:'automatic_analysis_unavailable'});
  }
  const raw=await p.source(owner);
  const after=parseObservationContext(await p.context(authorization),owner);
  if(before.fingerprint!==after.fingerprint||before.premium!==after.premium||after.analysisMode!=='automatic-v1')return reply(409,{error:'context_changed'});
  const embedded=(raw as any)?.snapshot?.observation?.context;
  if(embedded&&(embedded.fingerprint!==after.fingerprint||embedded.premium!==after.premium))return reply(409,{error:'context_changed'});
  const now=p.now?.()??Date.now(),view=rules14PreviewFromSource(raw,owner,after.premium,now);
  if(after.premium&&(after.accessValidUntil??0)<=now)return reply(403,{error:'access_unverified'});
  return reply(200,view);
 }catch{return reply(503,{error:'preview_unavailable'});}
};}
