import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.83.0';
import {inlineImage, render} from './model.ts';
import {FUTURE_SELF_PROMPT_REVISION,relativeLossPercent} from '../_shared/future-self-goal.ts';
const base=Deno.env.get('SUPABASE_URL')!;
const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,DELETE,OPTIONS',
  'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info,cache-control','Cache-Control':'private, no-store',
  'X-Content-Type-Options':'nosniff','Content-Type':'application/json'};
const out=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function validAccess(value:unknown):value is {free_used:boolean;requires_premium:boolean}{
  return !!value && typeof value==='object' && 'free_used' in value && typeof value.free_used==='boolean'
    && 'requires_premium' in value && typeof value.requires_premium==='boolean';
}
const available=()=>Deno.env.get('FUTURE_SELF_ZDR_VERIFIED')==='true'&&!!Deno.env.get('FUTURE_SELF_OPENROUTER_KEY');
Deno.serve(async (req:Request)=>{
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(!['GET','POST','DELETE'].includes(req.method))return out({code:'unsupported'},405);
  let id:string|undefined, owner:string|undefined;
  const db=createClient(base,key,{auth:{persistSession:false,autoRefreshToken:false}});
  try {
    const bearer=req.headers.get('Authorization');
    if(!bearer?.startsWith('Bearer ')||bearer.length>12000) return out({code:'unauthorized'},401);
    const token=bearer.slice(7);
    const {data:{user},error:authError}=await db.auth.getUser(token);
    if(authError||!user||user.is_anonymous!==false)return out({code:'unauthorized'},401);
    owner=user.id;
    const [membership, profile]=await Promise.all([
      db.from('future_self_pilot_members').select('user_id').eq('user_id',owner).maybeSingle(),
      db.from('users').select('date_of_birth,goal_weight,weight_unit').eq('id',owner).maybeSingle(),
    ]);
    if(membership.error||profile.error)return out({code:'unavailable'},503);
    const birthday=new Date();birthday.setUTCFullYear(birthday.getUTCFullYear()-18);
    const p=profile.data;
    if(!membership.data||!p?.date_of_birth||!(Date.parse(p.date_of_birth)<=birthday.getTime()))return out({code:'disabled'},404);
    if(req.method==='DELETE'){
      const {error}=await db.rpc('future_self_remove',{p_owner:owner});
      return error?out({code:'unavailable'},503):out({deleted:true});
    }
    if(req.method==='GET'){
      const [saved,access]=await Promise.all([
        db.from('future_self_previews').select('source_photo_id,source_kg,target_kg,image,generated_at,change_pct,prompt_revision').eq('user_id',owner).maybeSingle(),
        db.rpc('future_self_access',{p_owner:owner}),
      ]);
      if(saved.error||access.error||!validAccess(access.data))return out({code:'unavailable'},503);
      return out({preview:saved.data,target_kg:p.goal_weight,unit:p.weight_unit,ready:available(),free_used:access.data.free_used,requires_premium:access.data.requires_premium});
    }
    // Consent is separate from saving a check-in. Cap the body even without Content-Length.
    const input=req.body?.getReader();if(!input)return out({code:'invalid'},400);
    let total=0,raw='';const decoder=new TextDecoder();
    try{while(true){const x=await input.read();if(x.done)break;total+=x.value.length;if(total>2048){await input.cancel();return out({code:'invalid'},400);}raw+=decoder.decode(x.value,{stream:true});}raw+=decoder.decode();}
    finally{input.releaseLock();}
    let args;try{args=JSON.parse(raw);}catch{return out({code:'invalid'},400);}
    if(args?.action==='report'){
      if(typeof args.generated_at!=='string'||args.generated_at.length>48||!Number.isFinite(Date.parse(args.generated_at))||
        !['inappropriate','inaccurate','other'].includes(args.reason))return out({code:'invalid'},400);
      const {data:reported,error}=await db.rpc('future_self_report',{p_owner:owner,p_generated_at:args.generated_at,p_reason:args.reason});
      if(error)return out({code:'unavailable'},503);
      return reported===true?out({reported:true}):out({code:'preview_changed'},409);
    }
    if(!args||args.consent!==true||args.own_adult_photo!==true||typeof args.photo_id!=='string'||!uuid.test(args.photo_id))return out({code:'invalid'},400);
    const photoId=args.photo_id;
    if(!available())return out({code:'unavailable'},503);
    const {data:photo,error:photoError}=await db.from('check_in_photos').select('check_in_id').eq('id',photoId).eq('user_id',owner).maybeSingle();
    if(photoError||!photo?.check_in_id)return out({code:'linked_weight_required'},422);
    const {data:checkin,error:weightError}=await db.from('check_ins').select('weight').eq('user_id',owner).eq('id',photo.check_in_id).maybeSingle();
    if(weightError||checkin?.weight==null)return out({code:'linked_weight_required'},422);
    const source=Number(checkin.weight),target=Number(p.goal_weight),amount=relativeLossPercent(source,target);
    if(!amount||Math.abs(source-Number(args.source_kg))>0.02||Math.abs(target-Number(args.target_kg))>0.02||typeof args.source_kg!=='number'||typeof args.target_kg!=='number')return out({code:'inputs_changed'},422);
    // Resolve only own photo through the existing private media endpoint.
    const media=await fetch(base+'/functions/v1/check-in-photos/media/original/'+photoId,{
      headers:{Authorization:bearer,apikey:Deno.env.get('SUPABASE_ANON_KEY')!},redirect:'error',signal:AbortSignal.timeout(12000)});
    const mime=media.headers.get('content-type')?.split(';')[0];
    const size=Number(media.headers.get('content-length'));
    if(!media.ok||media.redirected||!mime||!['image/jpeg','image/png','image/webp'].includes(mime)||!Number.isInteger(size)||size<1||size>3*1024*1024)return out({code:'photo_unsuitable'},422);
    const bytes=new Uint8Array(await media.arrayBuffer());
    if(bytes.length!==size)return out({code:'photo_unsuitable'},422);
    let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    const sourceImage='data:'+mime+';base64,'+btoa(binary);
    if(!inlineImage(sourceImage))return out({code:'photo_unsuitable'},422);
    const {data:reservation,error:limitError}=await db.rpc('future_self_reserve',{p_owner:owner,p_photo:photoId,p_change_pct:amount,p_prompt_revision:FUTURE_SELF_PROMPT_REVISION});
    if(limitError)return out({code:'unavailable'},503);
    if(!reservation?.id)return out({code:reservation?.code??'unavailable'},409);
    id=reservation.id;
    const preview=await render(Deno.env.get('FUTURE_SELF_OPENROUTER_KEY')!,sourceImage,amount);
    const {data:{user:still},error:stillError}=await db.auth.getUser(token);
    if(stillError||still?.id!==owner)throw Error('session_changed');
    const {data:saved,error:saveError}=await db.rpc('future_self_finish',{p_owner:owner,p_request:id,
      p_photo:photoId,p_source:source,p_target:target,p_image:preview,p_change_pct:amount,p_prompt_revision:FUTURE_SELF_PROMPT_REVISION});
    if(saveError||typeof saved?.generated_at!=='string'||!validAccess(saved))throw Error('save_unavailable');
    return out({preview:{source_photo_id:photoId,source_kg:source,target_kg:target,image:preview,generated_at:saved.generated_at,change_pct:amount,prompt_revision:FUTURE_SELF_PROMPT_REVISION},target_kg:target,unit:p.weight_unit,ready:true,free_used:saved.free_used,requires_premium:saved.requires_premium});
  }catch{
    if(owner&&id)await db.from('future_self_attempts').update({status:'failed'}).eq('id',id).eq('user_id',owner).eq('status','pending');
    return out({code:'unavailable'},503);
  }
});
