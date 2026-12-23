const states=new Set(['reviewed','legacy','unavailable']);
const slots=['breakfast','lunch','dinner','snack'];
const units=new Set(['g','mL','piece','slice','clove','packet','can']);
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x+'T12:00Z'))&&new Date(x+'T12:00Z').toISOString().slice(0,10)===x;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const clean=x=>typeof x==='string'&&x.length>0&&x.length<=160&&x===x.trim()&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(x);
const positive=x=>typeof x==='number'&&Number.isFinite(x)&&x>0&&x<=1e6;
const itemId=x=>typeof x==='string'&&/^(catalog:[a-z0-9-]{1,96}|gtin:[0-9]{8,14})$/.test(x);
export function projectMeals(meals){
 if(!Array.isArray(meals)||meals.length!==4||!slots.every(s=>meals.some(m=>m?.slot===s)))return null;
 const out=[];
 for(const m of meals){
  if(!uuid.test(m.recipeId)||!clean(m.recipeRevision)||!positive(m.multiplier)||m.multiplier<0.5||m.multiplier>2||
     m.grocery?.schema!==1||!['base_serving','selected_portion'].includes(m.grocery.basis)||
     !Array.isArray(m.grocery.items)||!m.grocery.items.length||m.grocery.items.length>80)return null;
  for(const i of m.grocery.items){
   if(!itemId(i?.productKey)||!clean(i.name)||!units.has(i.unit)||!(i.amount===null||positive(i.amount))||
      !(i.brand===null||clean(i.brand))||(i.productKey.startsWith('gtin:')&&!i.brand))return null;
   const amount=i.amount===null?null:i.amount*(m.grocery.basis==='base_serving'?m.multiplier:1);
   if(amount!==null&&!positive(amount))return null;
   out.push({productKey:i.productKey,name:i.name,brand:i.brand,unit:i.unit,amount});
  }
 }
 return out;
}
export async function reviewedGroceryEdge({owner,body,verifiedPremium,serviceDb,enabled}){
 const fail=(status,error)=>({status,body:{error}});
 if(!owner||!uuid.test(owner))return fail(401,'unauthorized');
 if(enabled!==true)return fail(503,'reviewed_grocery_unavailable');
 const s=body?.selections;
 if(body?.entrypoint!=='reviewed_grocery_sources'||body.reviewed_grocery_contract!==1||
    Object.keys(body).some(k=>!['entrypoint','reviewed_grocery_contract','selections'].includes(k))||
    !Array.isArray(s)||s.length<1||s.length>14||
    s.some(x=>!x||Object.keys(x).some(k=>!['date','plan_id'].includes(k))||!date(x.date)||!uuid.test(x.plan_id))||
    new Set(s.map(x=>x.date)).size!==s.length)return fail(400,'invalid_grocery_selection');
 try{
  if(await verifiedPremium()!==true)return fail(403,'premium_required');
  const r=await serviceDb.rpc('read_reviewed_grocery_sources_v1',{p_owner:owner,p_selection:s});
  if(r.error||!Array.isArray(r.data)||r.data.length!==s.length)return fail(503,'reviewed_grocery_unavailable');
  const expected=new Map(s.map(x=>[x.date,x.plan_id]));
  const entries=[];
  for(const row of r.data){
   if(!date(row?.planned_date)||expected.get(row.planned_date)!==row.plan_id||!states.has(row.state))return fail(503,'reviewed_grocery_unavailable');
   expected.delete(row.planned_date);
   const entry={date:row.planned_date,plan_id:row.plan_id,state:row.state};
   if(row.state==='reviewed'){
    const ingredients=projectMeals(row.snapshots);
    if(ingredients)entries.push({...entry,ingredients});
    else entries.push({...entry,state:'unavailable'});
   }else entries.push(entry);
  }
  return {status:200,body:{reviewed_grocery_contract:1,entries}};
 }catch{return fail(503,'reviewed_grocery_unavailable');}
}
// Unknown amounts are never substituted with a number, nor hide known quantities.
export function aggregateReviewedIngredients(entries){
 const map=new Map();
 for(const {ingredients} of entries.filter(e=>e.state==='reviewed'))for(const i of ingredients){
  const key=JSON.stringify([i.productKey,i.unit,i.amount===null]);
  const old=map.get(key);
  if(old&&old.amount!==null){old.amount+=i.amount;continue;}
  if(!old)map.set(key,{...i,key});
 }
 return [...map.values()];
}

