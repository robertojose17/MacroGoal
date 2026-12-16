import {readOwnerFoodPreferences} from '../../_shared/profile-food-preferences.mjs';
import {createClient} from 'npm:@supabase/supabase-js@2.83.0';
import {captureUSDA} from '../../_shared/nutritionProvider.mjs';
import {readNutritionGoalSnapshot} from '../../_shared/nutrition-goal-snapshot.ts';
import {savedFoodPreferences,savedMealConstraints} from '../../ai-coach/saved-food-preferences.ts';
import {createRCV2Reader} from '../../common-premium-authority/rc-v2-adapter.mjs';
import {approvedPantry,bindUsda,pantry,publicPreview} from './plan.mjs';
import {eligibleRecipes,chooseRecipeWeek} from './recipes.mjs';

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const url=Deno.env.get('SUPABASE_URL')!;
const identity=createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,options);
const db=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,options);
const table='onboarding_plan_previews_v1';
const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':'*',
  'access-control-allow-headers':'authorization, apikey, content-type, x-client-info','access-control-allow-methods':'POST, OPTIONS'};
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cooldown=24*60*60*1000;
const tryAgain=5*60*1000;
let usdaCache:{until:number;foods:any[]}|null=null;

async function readUsda(){
  if(usdaCache&&usdaCache.until>Date.now())return usdaCache.foods;
  const key=Deno.env.get('USDA_SEARCH_API_KEY');if(!key)throw Error('provider_unavailable');
  const batches=Array.from({length:Math.ceil(pantry.length/15)},(_,i)=>pantry.slice(i*15,(i+1)*15));
  const payload=(await Promise.all(batches.map(async batch=>{
    const response=await fetch('https://api.nal.usda.gov/fdc/v1/foods',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(8500),
      headers:{'X-Api-Key':key,'Content-Type':'application/json'},
      body:JSON.stringify({fdcIds:batch.map(f=>f.id),format:'full'}),
    });
    if(!response.ok)throw Error('provider_unavailable');
    const result=await response.json();if(!Array.isArray(result))throw Error('provider_unavailable');
    return result;
  }))).flat();
  const foods=pantry.flatMap(item=>{
    const matches=payload.filter(f=>f?.fdcId===item.id);
    if(matches.length!==1)return [];
    const food=matches[0];
    try {
      const bound=bindUsda(item,food,captureUSDA(food,{expectedId:String(item.id),capturedAt:new Date().toISOString()}));
      return bound?[bound]:[];
    }catch{return [];}
  });
  if(foods.length<10)throw Error('provider_unavailable');
  usdaCache={until:Date.now()+12*60*60*1000,foods};
  return foods;
}
async function readInputs(owner:string,language:string){
  const [goal,profile,preferences]=await Promise.all([
    readNutritionGoalSnapshot(db,owner),
    db.from('users').select('onboarding_completed').eq('id',owner).maybeSingle(),
    readOwnerFoodPreferences(db,owner),
  ]);
  if(profile.error||profile.data?.onboarding_completed!==true)throw Error('onboarding_incomplete');
  const saved=savedFoodPreferences(preferences);
  // Keep freeform text out of third-party prompts. It is screened locally.
  // Unsupported allergy-like language is not silently interpreted as a preference.
  if(/\b(allerg\w*|alerg\w*|intoler\w*|celiac\w*|celiaqu\w*)\b/i.test(saved.disliked_foods))throw Error('preferences_unavailable');
  const constraints=savedMealConstraints({...saved,dietary_restrictions:[]});
  const approved=approvedPantry(saved,constraints);
  const context=JSON.stringify({version:2,language,goal,saved});
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(context));
  return {goal,saved,approved,hash:[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('')};
}
async function askOpenRouter(body:any,timeout:number){
  const key=Deno.env.get('OPENROUTER_API_KEY');if(!key)throw Error('provider_unavailable');
  const response=await fetch('https://openrouter.ai/api/v1/chat/completions',{
    method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',
      'X-Title':'Macro Goal Onboarding Plan'},
    signal:AbortSignal.timeout(timeout),body:JSON.stringify(body),
  });
  if(!response.ok)throw Error('provider_unavailable');
  return (await response.json())?.choices?.[0]?.message;
}
async function generateWeek(foods:any[],goal:any,saved:ReturnType<typeof savedFoodPreferences>,es:boolean){
  const {data,error}=await db.from('onboarding_recipe_catalog_v1')
    .select('recipe_id,origin,source_url,canonical_source_url,evidence,image_url,image_license_reference,reviewed_at,title_en,title_es,steps_en,steps_es,slots,styles,ingredients')
    .eq('available',true).order('recipe_id').limit(160);
  if(error)throw Error('provider_unavailable');
  const recipes=eligibleRecipes(data,foods,saved,es);
  return chooseRecipeWeek(recipes,goal,es,async (catalog,attempt)=>{
    const m=await askOpenRouter({model:'openai/gpt-4o-mini',response_format:{type:'json_object'},
      max_tokens:3400,temperature:0.35,messages:[
        {role:'system',content:'Select existing reviewed recipes only; never create or edit dishes. Return JSON {days:[[[recipeId,portionMultiplier],...],...]}. Seven days, four distinct recipes per day, in breakfast/lunch/dinner/snack order. Each recipe must allow its slot. Portion multiplier 0.5 to 2 scales the entire recipe. Meet daily calories, protein, carbs, fats simultaneously. Favor higher preference scores where practical. Make at least three distinct days. The catalog lists ID, allowed slots, exact nutrients per base serving, preference score. Do not output nutrition or any other fields.'},
        {role:'user',content:JSON.stringify({catalog,targets:[goal.daily_calories,goal.protein_g,goal.carbs_g,goal.fats_g],
          ...(attempt?{retry:'Prior selection failed validation; calculate totals for every day and verify slots.'}:{})})},
      ]},14000);
    return JSON.parse(m?.content??'');
  });
}

async function hasSandboxScope(owner:string){
  const {data,error}=await db.rpc('common_premium_qa_scope_v1',{p_actor:owner});
  return !error && data?.kind==='server_verified_test_account_registry' &&
    data?.policyContext==='test_account' && data?.environment==='SANDBOX' &&
    data?.actor===owner && Number.isFinite(data?.expiresAt) && data.expiresAt>Date.now();
}

async function entitlement(owner:string,sandboxOnly:boolean){
  const key=Deno.env.get('REVENUECAT_API_KEY_V2');
  if(!key)return 'unknown';
  const read=createRCV2Reader({projectId:'proj0d801cfa',getJSON:async (u:string,opts:RequestInit)=>{
    const r=await fetch(u,{...opts,headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(4000)});
    return {status:r.status,body:r.ok?await r.json():null};
  },maxPages:4,maxRequests:14});
  if(sandboxOnly){
    if(!await hasSandboxScope(owner))return 'inactive';
    const result=await read({actor:owner,environment:'SANDBOX'});
    return result.state==='active'&&'providerValidUntil' in result&&typeof result.providerValidUntil==='number'&&result.providerValidUntil>Date.now()?'active':
      result.state==='inactive'?'inactive':'unknown';
  }
  const result=await read({actor:owner,environment:'PRODUCTION'});
  if(result.state==='active'&&'providerValidUntil' in result&&typeof result.providerValidUntil==='number'&&result.providerValidUntil>Date.now())return 'active';
  // Sandbox may be used ONLY by the existing server-maintained QA allowlist.
  if(await hasSandboxScope(owner)){
    const sandbox=await read({actor:owner,environment:'SANDBOX'});
    if(sandbox.state==='active'&&'providerValidUntil' in sandbox&&typeof sandbox.providerValidUntil==='number'&&sandbox.providerValidUntil>Date.now())return 'active';
  }
  return result.state==='inactive'?'inactive':'unknown';
}

export async function handleOnboardingPreview(req: Request) {
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
  const token=/^Bearer (\S+)$/i.exec(req.headers.get('authorization')??'')?.[1];
  if(!token)return reply(401,{error:'authentication_required'});
  const {data,error}=await identity.auth.getUser(token);
  if(error||!data.user||data.user.is_anonymous)return reply(401,{error:'authentication_required'});
  const owner=data.user.id;
  if(Deno.env.get('ONBOARDING_PLAN_PREVIEW_ENABLED')!=='1')return reply(503,{error:'preview_unavailable'});
  // Default to the existing production sandbox allowlist. Public availability is explicit.
  const sandboxOnly=Deno.env.get('ONBOARDING_PLAN_PREVIEW_QA_ONLY')!=='0';
  if(sandboxOnly&&!await hasSandboxScope(owner))return reply(403,{error:'preview_unavailable'});
  const input=await req.json().catch(()=>null);
  if(!input||Object.keys(input).some(k=>!['action','language','id'].includes(k)))return reply(400,{error:'invalid_request'});
  const {action,id,language}=input;
  if(!((action==='preview'&&id===undefined&&['en','es'].includes(language))||
    (['unlock','reserve'].includes(action)&&typeof id==='string'&&uuid.test(id)&&language===undefined)||
    (['pending','resume'].includes(action)&&id===undefined&&language===undefined)))return reply(400,{error:'invalid_request'});
  try {
    if(action==='reserve'){
      const {data,error}=await db.from(table).update({checkout_started_at:new Date().toISOString()})
        .eq('user_id',owner).eq('preview_id',input.id).eq('state','ready').select('preview_id').maybeSingle();
      if(error)throw Error('preview_unavailable');
      return data?reply(200,{id:data.preview_id}):reply(404,{error:'preview_missing'});
    }
    // Non-generating reads never create another plan.
    if(action==='unlock'||action==='resume'||action==='pending'){
      if(action==='pending'||action==='resume'){
        const {data:reservation,error}=await db.from(table).select('preview_id,checkout_started_at')
          .eq('user_id',owner).eq('state','ready').maybeSingle();
        if(error)throw Error('preview_unavailable');
        if(!reservation?.checkout_started_at)return action==='pending'?reply(200,{id:null}):reply(404,{error:'preview_missing'});
        const {data:receipt,error:saveError}=await db.from('meal_plans').select('id')
          .eq('id',reservation.preview_id).eq('user_id',owner).maybeSingle();
        if(saveError)throw Error('preview_unavailable');
        if(receipt)return action==='pending'?reply(200,{id:null}):reply(404,{error:'preview_saved'});
        if(action==='pending')return reply(200,{id:reservation.preview_id});
        input.id=reservation.preview_id;
      }
      const {data:row,error}=await db.from(table).select('preview_id,plan,photo,started_at,goal_snapshot').eq('user_id',owner).eq('preview_id',input.id).eq('state','ready').maybeSingle();
      if(error)throw Error('preview_unavailable');
      if(!row)return reply(404,{error:'preview_missing'});
      const access=await entitlement(owner,sandboxOnly);
      if(access==='unknown')return reply(503,{error:'access_unavailable'});
      if(access!=='active')return reply(403,{error:'premium_required'});
      return reply(200,publicPreview(row,true));
    }
    const args=await readInputs(owner,input.language);
    const previous=await db.from(table).select('preview_id,context_hash,state,started_at,attempt_window_at,attempts,checkout_started_at').eq('user_id',owner).maybeSingle();
    if(previous.error)throw Error('preview_unavailable');
    const old=previous.data;
    if(old?.context_hash===args.hash&&old.state==='ready'){
      const {data:row,error}=await db.from(table).select('preview_id,plan,photo,started_at,goal_snapshot').eq('user_id',owner).eq('preview_id',old.preview_id).eq('state','ready').maybeSingle();
      if(error||!row)throw Error('preview_unavailable');
      return reply(200,publicPreview(row,false));
    }
    // Keep a checkout-linked week until saved; another device/language cannot replace it.
    if(old?.state==='ready'&&old.checkout_started_at){
      const {data:saved,error}=await db.from('meal_plans').select('id').eq('id',old.preview_id).eq('user_id',owner).maybeSingle();
      if(error)throw Error('preview_unavailable');
      if(!saved){
        const abandoned=Date.now()-Date.parse(old.checkout_started_at)>7*cooldown&&await entitlement(owner,sandboxOnly)==='inactive';
        if(!abandoned)return reply(409,{error:'checkout_recovery_required'});
      }
    }
    const now=Date.now(),startedAt=new Date(now).toISOString(), id=crypto.randomUUID();
    const changedReady=old?.state==='ready'&&old.context_hash!==args.hash&&!old.checkout_started_at;
    const stale=changedReady||now-Date.parse(old?.started_at??'')>(old?.state==='ready'?cooldown:tryAgain);
    if(old&&!stale)return reply(409,{error:old.state==='building'?'preview_building':old.state==='ready'?'preview_changed':'preview_retry_later'});
    const sameWindow=old&&now-Date.parse(old.attempt_window_at)<cooldown;
    if(sameWindow&&old.attempts>=2)return reply(429,{error:'preview_retry_later'});
    const lease={user_id:owner,preview_id:id,context_hash:args.hash,started_at:startedAt,
      attempt_window_at:sameWindow?old.attempt_window_at:startedAt,attempts:sameWindow?old.attempts+1:1,
      state:'building',plan:null,photo:null,goal_snapshot:null,checkout_started_at:null};
    const replace=old?db.from(table).update(lease).eq('user_id',owner).eq('preview_id',old.preview_id).eq('state',old.state):null;
    const reservation=replace?(await (old.checkout_started_at?replace.eq('checkout_started_at',old.checkout_started_at):replace.is('checkout_started_at',null)).select('preview_id').maybeSingle()):
      await db.from(table).insert(lease).select('preview_id').maybeSingle();
    if(reservation.error?.code==='23505'||(!reservation.error&&!reservation.data))return reply(409,{error:'preview_building'});
    if(reservation.error)throw Error('preview_unavailable');
    try{
      const allowed=new Set(args.approved.map(f=>f.id));
      const foods=(await readUsda()).filter(f=>allowed.has(f.id));
      if(!foods.length)throw Error('preferences_unavailable');
      const week=await generateWeek(foods,args.goal,args.saved,input.language==='es');
      const photo=week[0].meals[0].photo;
      if(!photo)throw Error('photo_unavailable');
      const current=await readInputs(owner,input.language);
      if(current.hash!==args.hash)throw Error('preview_changed');
      const ready=await db.from(table).update({state:'ready',plan:week,photo,goal_snapshot:args.goal}).eq('user_id',owner).eq('preview_id',id).eq('state','building')
        .select('preview_id,plan,photo,started_at,goal_snapshot').maybeSingle();
      if(ready.error||!ready.data)throw Error('preview_unavailable');
      return reply(200,publicPreview(ready.data,false));
    }catch(e){
      await db.from(table).update({state:'failed'}).eq('user_id',owner).eq('preview_id',id).eq('state','building');
      return reply(422,{error:e instanceof Error&&e.message==='preferences_unavailable'?'preferences_unavailable':'verified_plan_unavailable'});
    }
  }catch(e){
    return reply(503,{error:e instanceof Error&&['preferences_unavailable','onboarding_incomplete'].includes(e.message)?e.message:'preview_unavailable'});
  }
}
