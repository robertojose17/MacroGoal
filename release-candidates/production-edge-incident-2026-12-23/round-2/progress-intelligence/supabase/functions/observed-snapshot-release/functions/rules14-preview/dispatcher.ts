import {attentionHeaders} from './handler.ts';
type Handler=(request:Request)=>Promise<Response>;
export function createRules14PreviewDispatcher(existing:Handler,load:()=>Promise<{handleRules14Preview:Handler}>){return async(req:Request)=>{
 const modes=new URL(req.url).searchParams.getAll('mode');if(!modes.includes('rules14-preview-v1'))return existing(req);
 if(modes.length!==1)return new Response(JSON.stringify({error:'invalid_request'}),{status:400,headers:attentionHeaders});
 try{return await(await load()).handleRules14Preview(req);}catch{return new Response(JSON.stringify({error:'preview_unavailable'}),{status:503,headers:attentionHeaders});}
};}
