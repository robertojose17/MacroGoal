const headers={
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
  'Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type, x-erasure-status',
  'Cache-Control':'no-store',
  'Content-Type':'application/json',
};
export const receiptV4=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
// An opaque 122-bit UUID, issued only to the original authenticated requester,
// is a bearer capability. Never expose the owner's identity or mutate anything.
export function createReceiptStatusHandler(read:(receipt:string)=>Promise<unknown>, version: 'v1'|'v2'='v1'){
  return async(req:Request)=>{
    const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(req.method!=='POST')return reply(null,405);
    if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')??''))return reply(null,400);
    const length=Number(req.headers.get('content-length')??0);
    if(length>256 || !req.body)return reply(null,400);
    try{
      const reader=req.body.getReader();
      let bytes=0;const decoder=new TextDecoder('utf-8',{fatal:true});let payload='';
      for(;;){
        const next=await reader.read();if(next.done)break;
        bytes+=next.value.byteLength;
        if(bytes>256){await reader.cancel();return reply(null,400);}
        payload+=decoder.decode(next.value,{stream:true});
      }
      payload+=decoder.decode();
      const body=JSON.parse(payload);
      if(!body||Object.keys(body).length!==1||!receiptV4(body.receipt))return reply(null,400);
      const result=await read(body.receipt);
      const state=result==='pending'||result==='processed'?result:null;
      return reply(version==='v2'?{version:'v2',status:state}:state);
    }catch{return reply(null,503);}
  };
}

