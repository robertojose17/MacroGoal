import { supabase } from '@/lib/supabase/client';
import type { TablesInsert } from '@/lib/supabase/types';

type DiaryRow=Omit<TablesInsert<'meal_items'>,'meal_id'|'id'>;

/** Reusable diary write: insert the facts with their snapshot in one row/batch. */
export async function writeDiaryFoods(owner:string,date:string,mealType:string,rows:readonly DiaryRow[]){
  if(!rows.length || !/^(?:breakfast|lunch|dinner|snack|snacks)$/.test(mealType) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('invalid_diary_destination');
  const known=(x:unknown)=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
  if(rows.some(row=>![row.calories,row.protein,row.carbs,row.fats,row.fiber??0].every(known)||
    (row.grams!=null&&!known(row.grams))||(row.quantity!=null&&(!known(row.quantity)||row.quantity<=0))))throw Error('invalid_diary_nutrition');
  const assertOwner=async()=>{
    const {data,error}=await supabase.auth.getUser();
    if(error||data.user?.id!==owner)throw Error('diary_owner_changed');
  };
  const destination=()=>supabase.from('meals').select('id').eq('user_id',owner).eq('date',date).eq('meal_type',mealType).maybeSingle();
  await assertOwner();
  const initial=await destination();
  if(initial.error)throw initial.error;
  let mealId=initial.data?.id;
  if(!mealId){
    const created=await supabase.from('meals').insert({user_id:owner,date,meal_type:mealType}).select('id').single();
    if(created.error?.code==='23505'){
      const existing=await destination();if(existing.error)throw existing.error; mealId=existing.data?.id;
    }else{if(created.error)throw created.error;mealId=created.data?.id;}
  }
  if(!mealId)throw Error('diary_destination_missing');
  await assertOwner();
  const {data,error}=await supabase.from('meal_items').insert(rows.map(row=>({...row,meal_id:mealId}))).select('id');
  if(error)throw error;
  if(data?.length!==rows.length)throw Error('diary_receipt_missing');
  return {meal_id:mealId,meal_item_ids:data.map(row=>row.id)};
}
