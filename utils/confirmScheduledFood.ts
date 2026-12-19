import { supabase } from '@/lib/supabase/client';

const columns=['meal_id','food_id','food_item_id','food_name','food_brand','quantity','grams','serving_unit',
 'serving_description','calories','protein','carbs','fats','fiber'] as const;
type Column=typeof columns[number];
export type ScheduledFoodConfirmation=Readonly<Record<Column,string|number|null>&{
  id:string; owner:string; revision:string|null; reviewedDate:string|null;
}>;
const numeric=new Set<Column>(['quantity','grams','calories','protein','carbs','fats','fiber']);
const vital=new Set<Column>(['meal_id','quantity','calories','protein','carbs','fats']);

/** Capture saved values before Food fills any gaps in display-only data. */
export function scheduledFoodConfirmation(raw:Record<string,unknown>,owner:string,expectedDate?:string):ScheduledFoodConfirmation|null{
  if(!owner||typeof raw.id!=='string'||!raw.id||raw.is_scheduled!==true)return null;
  if(raw.planning_revision!==null&&typeof raw.planning_revision!=='string')return null;
  const marker=raw.reviewed_calendar_marker;
  if(marker!==null && marker!==undefined && marker!=='true')return null;
  if(marker==='true' && (typeof expectedDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(expectedDate)))return null;
  const reviewedDate=marker==='true'? expectedDate! : null;
  const facts={} as Record<Column,string|number|null>;
  for(const col of columns){
    const val=raw[col];
    if(val===null&&!vital.has(col)){facts[col]=null;continue;}
    if(numeric.has(col)?(typeof val!=='number'||!Number.isFinite(val)||val<0):typeof val!=='string')return null;
    facts[col]=val as string|number;
  }
  if(typeof facts.quantity!=='number'||facts.quantity<=0)return null;
  return { ...facts,id:raw.id,owner,revision:raw.planning_revision,reviewedDate };
}

/** One conditional update serializes against Planning's edit/removal. */
export async function confirmScheduledFood(expected:ScheduledFoodConfirmation):Promise<boolean>{
  const auth=await supabase.auth.getUser();
  if(auth.error||auth.data.user?.id!==expected.owner)throw Error('diary_owner_changed');
  if(expected.reviewedDate){
    const {data,error}=await supabase.functions.invoke('generate-meal-plan',{body:{
      entrypoint:'reviewed_food_confirm',food_row_id:expected.id,food_date:expected.reviewedDate,
    }});
    if(error)throw error;
    if(data?.state!=='confirmed'||data.food_row_id!==expected.id||
      data.food_date!==expected.reviewedDate||typeof data.confirmed_at!=='string'||
      !Number.isFinite(Date.parse(data.confirmed_at)))throw Error('food_confirmation_unverified');
    const after=await supabase.auth.getUser();
    if(after.error||after.data.user?.id!==expected.owner)throw Error('diary_owner_changed');
    return true;
  }
  let query=supabase.from('meal_items').update({is_scheduled:false})
    .eq('id',expected.id).eq('is_scheduled',true)
    .filter('off_data->>_macrogoal_reviewed_calendar_v1','is','null');
  for(const col of columns){
    const value=expected[col];
    query=query.filter(col,value===null?'is':'eq',value===null?'null':String(value));
  }
  query=query.filter('off_data->_macrogoal_planning_v2->>revision',
    expected.revision===null?'is':'eq',expected.revision??'null');
  const {data,error}=await query.select('id').maybeSingle();
  if(error)throw error;
  return data?.id===expected.id;
}
