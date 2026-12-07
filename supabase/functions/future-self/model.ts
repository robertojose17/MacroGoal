export const MODEL = 'google/gemini-3.1-flash-image';
export const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const maxImage = 5 * 1024 * 1024;
export function inlineImage(value: unknown): value is string {
  if (typeof value!=='string'||value.length>maxImage) return false;
  const m=/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!m || m[2].length%4!==0) return false;
  return m[1]==='jpeg'?m[2].startsWith('/9j/'):m[1]==='png'?m[2].startsWith('iVBORw0KGgo'):m[2].startsWith('UklGR');
}
export function body(source: string, amount: number) {
  if (!inlineImage(source)) throw Error('invalid_image');
  if(!Number.isInteger(amount)||amount<1||amount>30)throw Error('invalid_relative_change');
  return {model:MODEL,modalities:['image','text'],image_config:{image_size:'1K',aspect_ratio:'3:4'},
    provider:{only:['google-vertex/global'],allow_fallbacks:false,zdr:true},
    messages:[{role:'user',content:[
      {type:'text',text:'Create one photorealistic illustrative body progression, not a prediction. Edit this photo of one fully clothed adult; if not suitable do not edit. Keep the person unmistakably the same. Preserve their face, hair, clothes, pose, background, lighting and framing. Use an approximate '+amount+' percent relative body-weight reduction only as a guide for how subtle the silhouette change should be. That input is not a body-fat percentage, not a reduction applied directly to body width, and not a medical prediction. Preserve existing muscle and individual proportions as much as possible. Do not add muscle, abs, skin exposure, text or new anatomy. No retouching.'},
      {type:'image_url',image_url:{url:source}},
    ]}]};
}
export async function render(key:string,source:string,amount:Parameters<typeof body>[1], request=fetch) {
  const response=await request(ENDPOINT,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Cache-Control':'no-store'},
    body:JSON.stringify(body(source,amount)),signal:AbortSignal.timeout(55_000),redirect:'error'});
  if(!response.ok||response.redirected||!response.body)throw Error('generation_unavailable');
  const reader=response.body.getReader();const chunks:Uint8Array[]=[];let bytes=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.length;if(bytes>maxImage+65536){await reader.cancel();throw Error('generation_unavailable');}chunks.push(value);}}finally{reader.releaseLock();}
  const payload=new Uint8Array(bytes);let offset=0;for(const chunk of chunks){payload.set(chunk,offset);offset+=chunk.length;}
  const result=JSON.parse(new TextDecoder().decode(payload));
  const candidate=result?.choices?.[0]?.message?.images?.[0]?.image_url?.url;
  if(!inlineImage(candidate))throw Error('generation_unavailable');
  return candidate;
}
