import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { supabase } from '@/lib/supabase/client';
import type { Database, Json } from '@/lib/supabase/types';
import type { AcceptedGoalSnapshot } from '@/utils/activeGoal';

export type CompletePlanItem = Omit<Database['public']['Tables']['meal_plan_items']['Insert'], 'plan_id' | 'id' | 'food_id' | 'created_at' | 'translations'>;
export type CompletePlanInput = {
  name: string;
  description: string | null;
  startDate: string;
  endDate: string;
  items: CompletePlanItem[];
};

type RpcInput = {
  p_owner: string; p_request_id: string; p_name: string; p_description: string | null;
  p_start_date: string; p_end_date: string; p_items: Json; p_goal: Json | null;
};
const rpc = supabase.rpc.bind(supabase) as unknown as (
  fn: 'save_complete_meal_plan_v1', args: RpcInput,
) => Promise<{data: string | null; error: {message: string} | null}>;
const inFlight = new Map<string, Promise<string>>();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const assertOwner = async (owner: string) => {
  const {data,error} = await supabase.auth.getUser();
  if (!owner || error || data.user?.id !== owner) throw Error('account_changed');
};

function requestId(key: string): Promise<string> {
  const active = inFlight.get(key);
  if (active) return active;
  const next = (async () => {
    const saved = await AsyncStorage.getItem(key);
    if (saved && uuid.test(saved)) return saved;
    const id = Crypto.randomUUID();
    if (!uuid.test(id)) throw Error('plan_request_unavailable');
    // No names/food/macros in storage. An unresolved identical attempt can retry after reload.
    await AsyncStorage.setItem(key,id);
    return id;
  })();
  inFlight.set(key,next);
  void next.finally(() => { if (inFlight.get(key) === next) inFlight.delete(key); }).catch(() => {});
  return next;
}

/** A missing receipt is not success. Retain the same id for an identical retry. */
export async function saveCompleteMealPlan(
  owner: string, plan: CompletePlanInput, goal?: AcceptedGoalSnapshot, isCurrent = () => true,
) {
  if (!plan.items.length) throw Error('invalid_plan_items');
  if (!isCurrent()) throw Error('plan_write_cancelled');
  await assertOwner(owner);
  const payload = {
    p_owner: owner, p_name: plan.name.trim(), p_description: plan.description,
    p_start_date: plan.startDate, p_end_date: plan.endDate,
    p_items: JSON.parse(JSON.stringify(plan.items)) as Json,
    p_goal: goal ? {...goal} as Json : null,
  };
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,JSON.stringify(payload));
  const key = '@macrogoal:plan-save-v1:'+hash;
  const id = await requestId(key);
  if (!isCurrent()) throw Error('plan_write_cancelled');
  await assertOwner(owner);
  if (!isCurrent()) throw Error('plan_write_cancelled');
  const result = await rpc('save_complete_meal_plan_v1',{...payload,p_request_id:id});
  if (result.error) throw Error(result.error.message);
  if (result.data !== id) throw Error('plan_receipt_missing');
  await assertOwner(owner);
  if (!isCurrent()) throw Error('plan_write_cancelled');
  return {
    id,
    acknowledge: async () => {
      if (await AsyncStorage.getItem(key) === id) await AsyncStorage.removeItem(key);
    },
  };
}
