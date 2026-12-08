import { supabase } from '@/lib/supabase/client';

const columns=['meal_id','food_id','food_item_id','food_name','food_brand','quantity','grams','serving_unit',
 'serving_description','calories','protein','carbs','fats','fiber'] as const;
type Column=typeof columns[number];
export type ScheduledFoodConfirmation=Readonly<Record<Column,string|number|null>&{
  id:string; owner:string; revision:string|null;
}>;
const numeric=new Set<Column>(['quantity','grams','calories','protein','carbs','fats','fiber']);
const vital=new Set<Column>(['meal_id','quantity','calories','protein','carbs','fats']);

/** Capture saved values before Food fills any gaps in display-only data. */
export function scheduledFoodConfirmation(raw:Record<string,unknown>,owner:string):ScheduledFoodConfirmation|null{
  if(!owner||typeof raw.id!=='string'||!raw.id||raw.is_scheduled!==true)return null;
  if(raw.planning_revision!==null&&typeof raw.planning_revision!=='string')return null;
  const facts={} as Record<Column,string|number|null>;
  for(const col of columns){
    const val=raw[col];
    if(val===null&&!vital.has(col)){facts[col]=null;continue;}
    if(numeric.has(col)?(typeof val!=='number'||!Number.isFinite(val)||val<0):typeof val!=='string')return null;
    facts[col]=val as string|number;
  }
  if(typeof facts.quantity!=='number'||facts.quantity<=0)return null;
  return { ...facts,id:raw.id,owner,revision:raw.planning_revision };
}

/** One conditional update serializes against Planning's edit/removal. */
export async function confirmScheduledFood(expected:ScheduledFoodConfirmation):Promise<boolean>{
  const auth=await supabase.auth.getUser();
  if(auth.error||auth.data.user?.id!==expected.owner)throw Error('diary_owner_changed');
  let query=supabase.from('meal_items').update({is_scheduled:false})
    .eq('id',expected.id).eq('is_scheduled',true);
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
