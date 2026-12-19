import {WEEKLY_PLAN_LIMIT} from './weeklyPremiumPolicy';
import type { Database, Json } from '@/lib/supabase/types';
import { makeManualPlanRecipe, manualRecipeTarget } from './manualPlanRecipe';
import type { RecipeResult } from '@/hooks/useRecipeFinder';
import { jsonRecord } from './jsonValue';
import { supabase } from '@/lib/supabase/client';
import { toLocalDateString } from '@/utils/dateUtils';
import { planningWeekDates } from './planningCalendar';
import {
  buildReferenceGroceryList, buildSelectedGroceryList, normalizeGrocerySelections, readDateGroceryProjection,
  type GroceryListResponse, type GrocerySelection,
} from './planningGroceries';
export type { GroceryListResponse, GrocerySelection } from './planningGroceries';

async function getCurrentUserId(): Promise<string> {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) throw new Error('Not authenticated');
  return user.id;
}

export interface MealPlan {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  created_at: string | null;
}

export interface MealPlanItem {
  id: string;
  plan_id: string;
  date: string;
  meal_type: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  food_name: string;
  brand?: string;
  quantity: number;
  grams?: number;
  serving_unit?: string;
  serving_description?: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  fiber?: number;
  dish_description?: string;
  recipe_url?: string;
  food_item_id?: string | null;
  food_id?: string | null;
  nutrition_snapshot?: Json | null;
  translations?: { [key: string]: Json | undefined };
}

function mealType(value: string): MealPlanItem['meal_type'] {
  if (value === 'breakfast' || value === 'lunch' || value === 'dinner' || value === 'snack') return value;
  throw new Error('invalid_meal_type');
}
function mealPlanItem(row: Database['public']['Tables']['meal_plan_items']['Row']): MealPlanItem {
  return { ...row, meal_type: mealType(row.meal_type), brand: row.brand ?? undefined,
    grams: row.grams ?? undefined, serving_unit: row.serving_unit ?? undefined,
    serving_description: row.serving_description ?? undefined, fiber: row.fiber ?? undefined,
    dish_description: row.dish_description ?? undefined, recipe_url: row.recipe_url ?? undefined,
    translations: jsonRecord(row.translations) };
}
function nutrient(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('nutrition_unavailable');
  return value;
}

export interface MealPlanDetail extends MealPlan {
  user_id: string;
  items: MealPlanItem[];
}

export interface AddMealPlanItemBody {
  date: string;
  meal_type: string;
  food_name: string;
  brand?: string;
  quantity?: number;
  grams?: number;
  serving_unit?: string | null;
  serving_description?: string;
  calories?: number;
  protein?: number;
  carbs?: number;
  fats?: number;
  fiber?: number | null;
  dish_description?: string;
  recipe_url?: string;
  food_item_id?: string | null;
  food_id?: string | null;
  nutrition_snapshot?: Json | null;
}

export async function listMealPlans(): Promise<{ plans: MealPlan[] }> {
  console.log('[MealPlansApi] listMealPlans()');
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from('meal_plans')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[MealPlansApi] listMealPlans error:', error.message);
    throw new Error(error.message);
  }
  return { plans: data || [] };
}

export type MealPlanWriteGuard = { expectedUserId: string; isCurrent: () => boolean };
async function assertMealPlanWriter(guard: MealPlanWriteGuard): Promise<void> {
  if (!guard.isCurrent()) throw Error('plan_write_cancelled');
  const owner = await getCurrentUserId();
  if (!guard.isCurrent()) throw Error('plan_write_cancelled');
  if (owner !== guard.expectedUserId) throw Error('account_changed');
}

export async function createMealPlan(body: { name: string; start_date: string; end_date: string }, guard?: MealPlanWriteGuard): Promise<MealPlan> {
  console.log('[MealPlansApi] createMealPlan()', body);
  const userId = await getCurrentUserId();

  // Ensure dates are valid strings — never pass null/undefined to Supabase
  const today = new Date();
  const startDate = body.start_date && body.start_date.length === 10 ? body.start_date : toLocalDateString(today);
  const nextWeek = new Date(today);
  nextWeek.setDate(today.getDate() + 6);
  const endDate = body.end_date && body.end_date.length === 10 ? body.end_date : toLocalDateString(nextWeek);

  console.log('[MealPlansApi] Inserting with dates:', startDate, endDate);

  if (guard) {
    await assertMealPlanWriter(guard);
    if (userId !== guard.expectedUserId) throw Error('account_changed');
  }
  const { data, error } = await supabase
    .from('meal_plans')
    .insert({ user_id: userId, name: body.name, start_date: startDate, end_date: endDate })
    .select()
    .single();
  if (error) {
    console.error('[MealPlansApi] createMealPlan error:', error.message, error.code, error.details);
    throw new Error(error.message);
  }
  return data;
}

// TestFlight entitlement boundary for manual creation; no legacy plans are removed.
let manualCreationInFlight = false;
export async function createManualMealPlan(body: Parameters<typeof createMealPlan>[0],
  access: {ownerId:string; premium:boolean}) {
  if(manualCreationInFlight)throw Error('planning_busy');
  manualCreationInFlight=true;
  try{
    const owner=await getCurrentUserId();
    if(owner!==access.ownerId) throw Error('account_changed');
    if(!access.premium){
      const result=await supabase.from('meal_plans').select('id',{head:true,count:'exact'}).eq('user_id',owner);
      if(result.error||result.count===null) throw Error('planning_access_unavailable');
      if(result.count>=1)throw Error(WEEKLY_PLAN_LIMIT);
    }
    return await createMealPlan(body,{expectedUserId:owner,isCurrent:()=>manualCreationInFlight});
  }finally{manualCreationInFlight=false;}
}

export async function getMealPlan(planId: string): Promise<MealPlanDetail> {
  console.log('[MealPlansApi] getMealPlan()', planId);
  const userId = await getCurrentUserId();
  const { data: plan, error: planError } = await supabase
    .from('meal_plans')
    .select('*')
    .eq('id', planId)
    .eq('user_id', userId)
    .single();
  if (planError || !plan) {
    console.error('[MealPlansApi] getMealPlan error:', planError?.message);
    throw new Error(planError?.message || 'Plan not found');
  }
  const { data: items, error: itemsError } = await supabase
    .from('meal_plan_items')
    .select('*')
    .eq('plan_id', planId)
    .order('date', { ascending: true })
    .order('created_at', { ascending: true });
  if (itemsError) {
    console.error('[MealPlansApi] getMealPlan items error:', itemsError.message);
    throw new Error(itemsError.message);
  }

  const fixedItems = (items ?? []).map(mealPlanItem);

  return { ...plan, items: fixedItems };
}

export async function deleteMealPlan(planId: string): Promise<void> {
  console.log('[MealPlansApi] deleteMealPlan()', planId);
  const userId = await getCurrentUserId();
  const { error } = await supabase
    .from('meal_plans')
    .delete()
    .eq('id', planId)
    .eq('user_id', userId);
  if (error) {
    console.error('[MealPlansApi] deleteMealPlan error:', error.message);
    throw new Error(error.message);
  }
}

/** One recipe instance is one atomic row. A retry only verifies its original id. */
export async function addManualPlanRecipe(
  target: NonNullable<ReturnType<typeof manualRecipeTarget>>, id: string, recipe: RecipeResult,
  servings: number, description: string, guard: MealPlanWriteGuard,
): Promise<void> {
  if (!manualRecipeTarget(target.planId, target.date, target.meal)) throw Error('invalid_plan_recipe_target');
  await assertMealPlanWriter(guard);
  const { data: plan, error: planError } = await supabase.from('meal_plans')
    .select('id,start_date,end_date').eq('id',target.planId).eq('user_id',guard.expectedUserId).maybeSingle();
  if (planError || !plan || target.date < plan.start_date || target.date > plan.end_date) throw Error('invalid_plan_recipe_target');
  const candidate = { ...makeManualPlanRecipe(recipe, servings, description),
    id, plan_id: target.planId, date: target.date, meal_type: target.meal };
  await assertMealPlanWriter(guard);

  try {
    const write = await supabase.from('meal_plan_items').insert(candidate).select('id').single();
    if (!write.error && write.data?.id === id) return;
  } catch { /* Check whether the original write committed before reporting failure. */ }
  await assertMealPlanWriter(guard);
  const check = await supabase.from('meal_plan_items').select('id').eq('id', id)
    .eq('plan_id', target.planId).eq('date', target.date).eq('meal_type', target.meal).maybeSingle();
  if (check.error || check.data?.id !== id) throw Error('plan_recipe_save_unconfirmed');
}

export async function addMealPlanItem(planId: string, body: AddMealPlanItemBody, guard?: MealPlanWriteGuard): Promise<MealPlanItem> {
  console.log('[MealPlansApi] addMealPlanItem()', planId, body.food_name);
  if (guard) await assertMealPlanWriter(guard);
  const type = mealType(body.meal_type);
  const nutrition = { calories: nutrient(body.calories), protein: nutrient(body.protein), carbs: nutrient(body.carbs), fats: nutrient(body.fats) };
  if (body.fiber != null) nutrient(body.fiber);
  const { data, error } = await supabase
    .from('meal_plan_items')
    .insert({
      plan_id: planId,
      date: body.date,
      meal_type: type,
      food_name: body.food_name,
      brand: body.brand || null,
      quantity: body.quantity ?? 1,
      grams: body.grams ?? null,
      serving_unit: body.serving_unit || null,
      serving_description: body.serving_description || null,
      calories: nutrition.calories,
      protein: nutrition.protein,
      carbs: nutrition.carbs,
      fats: nutrition.fats,
      fiber: body.fiber ?? null,
      dish_description: body.dish_description || null,
      recipe_url: body.recipe_url || null,
      food_item_id: body.food_item_id || null,
      food_id: body.food_id || null,
      ...(body.nutrition_snapshot?{nutrition_snapshot:body.nutrition_snapshot}:{}),
    })
    .select()
    .single();
  if (error) {
    console.error('[MealPlansApi] addMealPlanItem error:', error.message);
    throw new Error(error.message);
  }
  // Fire-and-forget: translate the new meal plan item food name
  supabase.functions.invoke('translate-record', {
    body: {
      table: 'meal_plan_items',
      id: data.id,
      fields: { name: data.food_name },
      target_languages: ['es'],
    },
  }).catch(() => {});
  return mealPlanItem(data);
}

export async function updateMealPlan(planId: string, body: { name?: string; start_date?: string; end_date?: string }): Promise<void> {
  console.log('[MealPlansApi] updateMealPlan()', planId, body);
  const userId = await getCurrentUserId();
  const { error } = await supabase
    .from('meal_plans')
    .update(body)
    .eq('id', planId)
    .eq('user_id', userId);
  if (error) {
    console.error('[MealPlansApi] updateMealPlan error:', error.message);
    throw new Error(error.message);
  }
}

export async function updateMealPlanItem(planId: string, itemId: string, body: { grams?: number | null; quantity?: number; calories?: number; protein?: number; carbs?: number; fats?: number; fiber?: number | null; serving_description?: string | null; serving_unit?: string | null; nutrition_snapshot?: Json | null }): Promise<void> {
  console.log('[MealPlansApi] updateMealPlanItem()', planId, itemId, body);
  const { data,error } = await supabase
    .from('meal_plan_items')
    .update(body)
    .eq('id', itemId)
    .eq('plan_id', planId).select('id').single();
  if (!data && !error)throw Error('meal_plan_item_write_unverified');
  if (error) {
    console.error('[MealPlansApi] updateMealPlanItem error:', error.message);
    throw new Error(error.message);
  }
}

export async function deleteMealPlanItem(planId: string, itemId: string): Promise<void> {
  console.log('[MealPlansApi] deleteMealPlanItem()', planId, itemId);
  const { error } = await supabase
    .from('meal_plan_items')
    .delete()
    .eq('id', itemId)
    .eq('plan_id', planId);
  if (error) {
    console.error('[MealPlansApi] deleteMealPlanItem error:', error.message);
    throw new Error(error.message);
  }
}

const GROCERY_SOURCE_COLUMNS = 'id, plan_id, date, food_name, brand, quantity, grams, serving_unit, serving_description, food_item_id, food_id, nutrition_snapshot' as const;

/** Read ingredients only for plans owned by the signed-in account. */
async function getDatedGroceryProjection(owner:string, selection:readonly GrocerySelection[]){
  if(process.env.EXPO_PUBLIC_REVIEWED_GROCERY !== 'true')return undefined;
  if(selection.length>14)throw new Error('too_many_grocery_dates');
  const {data,error}=await supabase.functions.invoke('generate-meal-plan',{body:{
    entrypoint:'reviewed_grocery_sources',reviewed_grocery_contract:1,
    selections:selection.map(x=>({date:x.date,plan_id:x.planId})),
  }});
  if(await getCurrentUserId()!==owner)throw new Error('account_changed');
  // Do not show public finished-dish placeholder rows on a projection outage.
  if(error)throw new Error('reviewed_grocery_unavailable');
  return readDateGroceryProjection(data,selection);
}
async function getOwnedGrocerySource(owner: string, planIds: string[]) {
  if (!planIds.length) throw new Error('invalid_grocery_plans');
  const { data: plans, error: planError } = await supabase
    .from('meal_plans').select('id, name').eq('user_id', owner).in('id', planIds);
  if (planError) throw new Error(planError.message);
  if (plans?.length !== planIds.length) throw new Error('grocery_plan_not_found');
  const { data: items, error: itemsError } = await supabase
    .from('meal_plan_items').select(GROCERY_SOURCE_COLUMNS).in('plan_id', planIds).order('id');
  if (itemsError) throw new Error(itemsError.message);
  if (await getCurrentUserId() !== owner) throw new Error('account_changed');
  return { plans, rows: items ?? [] };
}

/** A detail entry uses the same dated quantities as Planning when the plan is
 * assigned this week; an unassigned plan is clearly a reference, not a week. */
export async function getGroceryList(
  planId: string, selections?: readonly GrocerySelection[],
): Promise<GroceryListResponse> {
  if (!/^[\w-]{1,64}$/.test(planId)) throw new Error('invalid_grocery_plans');
  const owner = await getCurrentUserId();
  const { plans, rows } = await getOwnedGrocerySource(owner, [planId]);
  if (selections !== undefined) {
    const selection = normalizeGrocerySelections(selections);
    if (selection.some(entry => entry.planId !== planId)) throw new Error('invalid_grocery_plans');
    return buildSelectedGroceryList(plans[0].name, rows, selection,await getDatedGroceryProjection(owner,selection));
  }

  const week = planningWeekDates(0);
  const { data: actual, error } = await supabase.from('day_plan_assignments')
    .select('date').eq('user_id', owner).eq('meal_plan_id', planId)
    .gte('date', week[0]).lte('date', week[6]).order('date');
  if (error) throw new Error(error.message);
  if (await getCurrentUserId() !== owner) throw new Error('account_changed');
  if (actual?.length) {
    const selections=actual.map(row => ({date: row.date, planId}));
    return buildSelectedGroceryList(plans[0].name, rows, selections,await getDatedGroceryProjection(owner,selections));
  }
  return buildReferenceGroceryList(plans[0].name, rows);
}

export interface DayAssignment {
  id: string;
  date: string; // 'YYYY-MM-DD'
  meal_plan_id: string;
  plan_name?: string;
}

/** Assign (or replace) a plan to a specific day. Uses upsert on (user_id, date). */
export async function assignPlanToDay(date: string, mealPlanId: string): Promise<void> {
  console.log('[MealPlansApi] assignPlanToDay()', date, mealPlanId);
  const userId = await getCurrentUserId();
  const { error } = await supabase
    .from('day_plan_assignments')
    .upsert({ user_id: userId, date, meal_plan_id: mealPlanId }, { onConflict: 'user_id,date' });
  if (error) throw new Error(error.message);
}

/** Remove the plan assignment for a specific day. */
export async function removePlanFromDay(date: string): Promise<void> {
  console.log('[MealPlansApi] removePlanFromDay()', date);
  const userId = await getCurrentUserId();
  const { error } = await supabase
    .from('day_plan_assignments')
    .delete()
    .eq('user_id', userId)
    .eq('date', date);
  if (error) throw new Error(error.message);
}

/** Get all assignments for a given month (YYYY-MM). */
export async function getMonthAssignments(yearMonth: string): Promise<DayAssignment[]> {
  console.log('[MealPlansApi] getMonthAssignments()', yearMonth);
  const userId = await getCurrentUserId();
  const startDate = `${yearMonth}-01`;
  const [year, month] = yearMonth.split('-').map(Number);
  const lastDay = new Date(year, month, 0).getDate(); // last day of the month
  const endDate = `${yearMonth}-${String(lastDay).padStart(2, '0')}`;
  const { data, error } = await supabase
    .from('day_plan_assignments')
    .select('id, date, meal_plan_id')
    .eq('user_id', userId)
    .gte('date', startDate)
    .lte('date', endDate);
  if (error) throw new Error(error.message);
  const rows = data || [];
  if (rows.length === 0) return [];
  const planIds = [...new Set(rows.map((r: any) => r.meal_plan_id))];
  const { data: plans } = await supabase
    .from('meal_plans')
    .select('id, name')
    .in('id', planIds);
  const planMap: Record<string, string> = {};
  for (const p of (plans || [])) planMap[(p as any).id] = (p as any).name;
  return rows.map((row: any) => ({
    id: row.id,
    date: row.date,
    meal_plan_id: row.meal_plan_id,
    plan_name: planMap[row.meal_plan_id],
  }));
}

/** Get all assignments within a date range (inclusive). */
export async function getRangeAssignments(startDate: string, endDate: string): Promise<DayAssignment[]> {
  console.log('[MealPlansApi] getRangeAssignments()', startDate, endDate);
  const userId = await getCurrentUserId();
  const { data, error } = await supabase
    .from('day_plan_assignments')
    .select('id, date, meal_plan_id')
    .eq('user_id', userId)
    .gte('date', startDate)
    .lte('date', endDate);
  if (error) throw new Error(error.message);
  const rows = data || [];
  if (rows.length === 0) return [];
  const planIds = [...new Set(rows.map((r: any) => r.meal_plan_id))];
  const { data: plans } = await supabase
    .from('meal_plans')
    .select('id, name')
    .in('id', planIds);
  const planMap: Record<string, string> = {};
  for (const p of (plans || [])) planMap[(p as any).id] = (p as any).name;
  return rows.map((row: any) => ({
    id: row.id,
    date: row.date,
    meal_plan_id: row.meal_plan_id,
    plan_name: planMap[row.meal_plan_id],
  }));
}

/** Consolidate one dated menu per selection; counts-only links aren't enough for a Full Plan. */
export async function getMultiPlanGroceryList(
  selections: readonly GrocerySelection[], rangeLabel: string,
): Promise<GroceryListResponse> {
  const selection = normalizeGrocerySelections(selections);
  const owner = await getCurrentUserId();
  const { rows } = await getOwnedGrocerySource(owner, [...new Set(selection.map(entry => entry.planId))]);
  return buildSelectedGroceryList(rangeLabel, rows, selection,await getDatedGroceryProjection(owner,selection));
}

