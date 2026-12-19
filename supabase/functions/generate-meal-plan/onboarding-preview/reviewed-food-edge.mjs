const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const day = /^\d{4}-\d{2}-\d{2}$/;
export async function reviewedFoodEdge({owner,body,serviceDb,enabled}) {
  if (!enabled) return {status:503,body:{error:"reviewed_food_disabled"}};
  if (typeof owner!=="string" || !uuid.test(owner)) return {status:401,body:{error:"unauthorized"}};
  const id=body.food_row_id, date=body.food_date;
  if (Object.keys(body).some(k=>!["entrypoint","food_row_id","food_date"].includes(k)) ||
      typeof id!=="string" || !uuid.test(id) || typeof date!=="string" || !day.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date)
    return {status:400,body:{error:"invalid_food_reference"}};
  const result=await serviceDb.rpc("confirm_marked_reviewed_food_v1",{
    p_owner:owner,p_food_row:id,p_expected_date:date,
  });
  if (result.error?.code==="P0002") return {status:409,body:{error:"reviewed_food_unavailable"}};
  const row=Array.isArray(result.data) && result.data.length===1 ? result.data[0] : null;
  if (result.error || row?.food_row_id!==id || row?.food_date!==date ||
      typeof row.confirmed_at!=="string" || !Number.isFinite(Date.parse(row.confirmed_at)))
    return {status:503,body:{error:"food_confirmation_unverified"}};
  return {status:200,body:{state:"confirmed",food_row_id:id,food_date:date,confirmed_at:row.confirmed_at}};
}

export async function readReviewedFoodEdge({owner,body,serviceDb,enabled}) {
  if(!enabled)return {status:503,body:{error:"reviewed_food_disabled"}};
  if(typeof owner!=="string"||!uuid.test(owner))return {status:401,body:{error:"unauthorized"}};
  const date=body.food_date,rows=body.food_row_ids;
  if(Object.keys(body).some(k=>!["entrypoint","food_date","food_row_ids"].includes(k))||
     !Array.isArray(rows)||rows.length<1||rows.length>100||new Set(rows).size!==rows.length||
     rows.some(id=>typeof id!=="string"||!uuid.test(id))||typeof date!=="string"||!day.test(date)||
     !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)
    return {status:400,body:{error:"invalid_food_reference"}};
  const {data,error}=await serviceDb.rpc("read_reviewed_calendar_food_v1",{p_owner:owner,p_date:date,p_rows:rows});
  if(error||!Array.isArray(data))return {status:503,body:{error:"food_presentation_unavailable"}};
  const authorized=new Set(rows);
  if(data.some(r=>r?.food_date!==date||typeof r.is_scheduled!=="boolean"||
      !authorized.delete(r.food_row_id)||!r.presentation||typeof r.presentation!=="object"||
      Array.isArray(r.presentation)||typeof r.presentation.recipeId!=="string"||!uuid.test(r.presentation.recipeId)))
    return {status:503,body:{error:"food_presentation_unavailable"}};
  return {status:200,body:{state:authorized.size?"partial":"complete",food_date:date,items:data}};
}
