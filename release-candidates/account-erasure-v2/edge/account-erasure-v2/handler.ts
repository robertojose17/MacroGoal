import { receiptV4 } from './receiptStatus.ts';
import { actorAllowed, uuid } from '../_shared/erasureIdentity.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type, x-erasure-status, x-erasure-intake',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
};

export function createErasureHandler(deps: {
  getUser: (token: string) => Promise<{ id: string; is_anonymous?: boolean } | null>;
  allowed: () => string[] | null;
  enqueue: (actor: string, receipt?: string) => Promise<unknown>;
  statusV2?: (req: Request) => Promise<Response>;
}) {
  return async (req: Request) => {
    const reply = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: cors });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
    if (req.headers.has('x-erasure-status')) {
      const version=req.headers.get('x-erasure-status');
      if (req.headers.has('x-erasure-intake')) return reply(null,400);
      return version==='v2'&&deps.statusV2?deps.statusV2(req):reply(null,400);
    }
    if(req.headers.get('x-erasure-intake')!=='v2')return reply(null,400);
    const token = /^Bearer (\S{1,12000})$/i.exec(req.headers.get('authorization') ?? '')?.[1];
    if (!token) return reply({ error: 'sign_in_required' }, 401);
    try {
      const user = await deps.getUser(token);
      if (!user || user.is_anonymous !== false) return reply({ error: 'sign_in_required' }, 401);
      if (!actorAllowed(deps.allowed(), user.id)) return reply({ error: 'not_available' }, 503);

      // Never read an actor from the body or query. Only the server-validated token decides.
      let clientReceipt: string|undefined;
      if(req.headers.has('x-erasure-intake')){
        if(req.headers.get('x-erasure-intake')!=='v2'||!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')??''))return reply(null,400);
        if(Number(req.headers.get('content-length')??0)>256||!req.body)return reply(null,400);
        const reader=req.body.getReader();let bytes=0,payload='';const decoder=new TextDecoder('utf-8',{fatal:true});
        try{
          for(;;){const next=await reader.read();if(next.done)break;bytes+=next.value.byteLength;if(bytes>256){await reader.cancel();return reply(null,400);}payload+=decoder.decode(next.value,{stream:true});}
          const parsed=JSON.parse(payload+decoder.decode());
          if(!parsed||Object.keys(parsed).length!==1||!receiptV4(parsed.receipt))return reply(null,400);
          clientReceipt=parsed.receipt.toLowerCase();
        }catch{return reply(null,400);}
      }
      const receipt = await deps.enqueue(user.id,clientReceipt);
      if (!uuid(receipt)) return reply({ error: 'not_available' }, 503);
      return reply({version:'v2',status:'accepted'},202);
    } catch {
      return reply({ error: 'not_available' }, 503);
    }
  };
}

