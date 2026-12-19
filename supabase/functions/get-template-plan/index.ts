import { isReviewedFeatureEnabled } from "../_shared/reviewed-feature-release.mjs";
import {reviewedProEdge} from "../generate-meal-plan/onboarding-preview/reviewed-pro-edge.mjs";
import {readNutritionGoalSnapshot} from "../_shared/nutrition-goal-snapshot.ts";
import {readV2Active} from "../sync-subscription/v2-positive.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildLinkedProMeals, isLinkedProPlan } from './linked-pro.mjs';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
);

// Mutable item type used during scaling
interface ScalingItem {
  id: string;
  food_name: string;
  food_item_id: string | null;
  base_grams: number;
  kcal_per_100g: number;
  protein_per_100g: number;
  carbs_per_100g: number;
  fats_per_100g: number;
  protein_role: string | null;
  meal_type: string | null;
  // mutable scaling fields
  _grams: number;
  _calories: number;
  _protein: number;
  _carbs: number;
  _fats: number;
}

// Multi-term fallback search: tries each pattern in order until one returns a result
const PROTEIN_SEARCH_TERMS: Record<string, string[]> = {
  'Eggs': ['egg%whole%cooked%scrambled', 'egg%whole%cooked', 'egg%whole%raw%frozen'],
  'Egg Whites': ['eggs%grade%large%egg%white', 'egg%white%raw%fresh', 'egg%white%raw'],
  'Chicken': ['chicken%broiler%breast%skinless%boneless%cooked%braised', 'chicken%breast%skinless%cooked', 'chicken%breast%cooked'],
  'Chicken Breast': ['chicken%broiler%breast%skinless%boneless%cooked%braised', 'chicken%breast%skinless%cooked'],
  'Grilled Chicken': ['chicken%broiler%breast%skinless%boneless%cooked%braised', 'chicken%breast%cooked'],
  'Turkey': ['turkey%ground%93%lean%pan-broiled', 'turkey%ground%93%lean', 'turkey%ground%lean'],
  'Ground Turkey': ['turkey%ground%93%lean%pan-broiled', 'turkey%ground%93%lean'],
  'Beef': ['beef%ground%90%lean', 'beef%ground%85%lean', 'beef%ground%lean'],
  'Ground Beef': ['beef%ground%90%lean', 'beef%ground%85%lean'],
  'Lean Ground Beef': ['beef%ground%90%lean', 'beef%ground%85%lean'],
  'Salmon': ['salmon%atlantic%farm%raised%raw', 'salmon%atlantic%raw', 'salmon%raw'],
  'Salmon Fillet': ['salmon%atlantic%farm%raised%raw', 'salmon%atlantic%raw'],
  'Tuna': ['tuna%light%canned%water%drained', 'tuna%light%canned', 'tuna%canned'],
  'Canned Tuna': ['tuna%light%canned%water%drained', 'tuna%light%canned'],
  'Shrimp': ['shrimp%farm%raised%raw', 'shrimp%raw', 'crustaceans%shrimp'],
  'Cod': ['cod%pacific%alaskan%frozen%wild', 'cod%pacific', 'cod%cooked'],
  'Cod Fillet': ['cod%pacific%alaskan%frozen%wild', 'cod%pacific'],
  'Greek Yogurt': ['yogurt%greek%plain%nonfat', 'yogurt%greek%plain', 'yogurt%greek'],
  'Cottage Cheese': ['cottage%cheese%full%fat', 'cottage%cheese%lowfat', 'cottage%cheese'],
  'Protein Shake': ['slimfast%meal%replacement%high%protein', 'protein%shake', 'meal%replacement%protein'],
  'Almonds': ['almonds%dry%roasted', 'nuts%almonds%dry%roasted', 'almonds'],
  'String Cheese': ['cheese%mozzarella%part%skim', 'mozzarella%part%skim', 'string%cheese'],
  'Tofu': ['tofu%raw%firm', 'tofu%firm', 'tofu'],
  'Halo Top Ice Cream': ['halo%top%ice%cream%vanilla', 'halo%top%vanilla', 'halo%top%ice%cream', 'halo%top'],
  'Quest Protein Bar': ['quest%bar%chocolate%chip%cookie%dough', 'quest%protein%bar', 'quest%bar'],
  'Quest Protein Cookie': ['quest%protein%cookie', 'quest%cookie'],
};

function recalcItem(item: ScalingItem): void {
  const g = item._grams / 100;
  item._calories = Math.round(g * item.kcal_per_100g);
  item._protein  = Math.round(g * item.protein_per_100g * 10) / 10;
  item._carbs    = Math.round(g * item.carbs_per_100g * 10) / 10;
  item._fats     = Math.round(g * item.fats_per_100g * 10) / 10;
}

function sumAll(items: ScalingItem[]): { cal: number; p: number; c: number; f: number } {
  return items.reduce(
    (acc, it) => ({
      cal: acc.cal + it._calories,
      p:   acc.p   + it._protein,
      c:   acc.c   + it._carbs,
      f:   acc.f   + it._fats,
    }),
    { cal: 0, p: 0, c: 0, f: 0 }
  );
}

async function lookupFoodMacros(
  proteinName: string
): Promise<{ id: string; name: string; kcal: number; protein: number; carbs: number; fats: number } | null> {
  const searchTerms = PROTEIN_SEARCH_TERMS[proteinName] ?? [proteinName.toLowerCase().replace(/\s+/g, '%')];

  for (const term of searchTerms) {
    const pattern = '%' + term + '%';
    const { data, error } = await supabase
      .from('food_items')
      .select('id, name, calories, protein, carbs, fat')
      .ilike('name', pattern)
      .order('data_quality_score', { ascending: false })
      .limit(1);

    if (error) {
      console.error(`[lookupFoodMacros] error for term "${term}":`, error.message);
      continue;
    }

    if (data && data.length > 0) {
      const fi = data[0];
      console.log(`[lookupFoodMacros] "${proteinName}" matched via "${term}": ${fi.name}`);
      return {
        id:      fi.id,
        name:    fi.name,
        kcal:    Number(fi.calories ?? 0),
        protein: Number(fi.protein  ?? 0),
        carbs:   Number(fi.carbs    ?? 0),
        fats:    Number(fi.fat      ?? 0),
      };
    }

    console.log(`[lookupFoodMacros] "${proteinName}" no match for term "${term}", trying next...`);
  }

  console.warn(`[lookupFoodMacros] "${proteinName}" exhausted all search terms, returning null`);
  return null;
}

// Helper: returns true for snack main_protein items (fixed-serving treats like Halo Top, Quest Bar).
// These items must NEVER be scaled — they always use their exact base_grams.
function isSnackMainProtein(item: ScalingItem): boolean {
  return (
    item.meal_type === 'snack' &&
    (item.protein_role === 'main_protein' || item.protein_role === 'protein_main')
  );
}

// Helper: returns true for ANY snack item when the plan is the "Lean Body with Sweets" plan
// (identified by the plan name containing 'sweet', case-insensitive).
// For this plan ALL snack items are fixed-serving treats and must NEVER be scaled.
function isLockedSnack(item: ScalingItem, isSweetPlan: boolean): boolean {
  if (isSweetPlan && item.meal_type === 'snack') return true;
  return isSnackMainProtein(item);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      },
    });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    // Verify an actual user session before reading any request-selected data.
    // Gateway/anon credentials and a caller-supplied user_id are not identity.
    const authorization = req.headers.get('Authorization') ?? '';
    const token = authorization.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) return authFailure(401, 'authentication_required');
    const actorClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: authData, error: authError } = await actorClient.auth.getUser(token);
    if (authError || !authData.user?.id) return authFailure(401, 'authentication_required');
    const actorId = authData.user.id;
    const body = await req.json();
    const { template_id, user_id } = body;
    if (user_id !== undefined && (typeof user_id !== 'string' || user_id.length === 0))
      return authFailure(400, 'invalid_user_id');
    if (user_id !== undefined && user_id !== actorId) return authFailure(403, 'owner_mismatch');
    if (Object.hasOwn(body,'reviewed_template_contract')) {
      const language = /^es(?:-|,|;|$)/i.test(req.headers.get('Accept-Language')??'') ? 'es' : 'en';
      const out=await reviewedProEdge({
        owner:actorId,body,db:supabase,enabled:isReviewedFeatureEnabled(name=>Deno.env.get(name),"REVIEWED_PRO_ENABLED"),language,
        hasPremium:()=>readV2Active(actorId,Deno.env.get('REVENUECAT_API_KEY_V2')??''),
        readOwner:async()=>{
          const goalSnapshot=await readNutritionGoalSnapshot(actorClient,actorId);
          const result=await actorClient.from('users').select('dietary_restrictions,protein_preferences,recipe_styles,disliked_foods')
            .eq('id',actorId).maybeSingle();
          if(result.error||!result.data)throw Error('profile_unavailable');
          return {goalSnapshot,profile:result.data};
        },
      });
      return new Response(JSON.stringify(out.body),{status:out.status,
        headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}});
    }


    // day_number: optional, defaults to 1.
    const requestedDayNumber: number | null =
      typeof body.day_number === 'number' ? body.day_number : null;

    // Normalize preferred_proteins to string[] per meal
    const normalizeToArray = (v: string | string[] | undefined): string[] => {
      if (!v) return [];
      return Array.isArray(v) ? v : [v];
    };

    let rawPreferred: Record<string, string | string[]> = {};

    if (body.preferred_proteins && typeof body.preferred_proteins === 'object') {
      rawPreferred = body.preferred_proteins as Record<string, string | string[]>;
    } else if (typeof body.preferred_protein === 'string' && body.preferred_protein) {
      rawPreferred = {
        lunch: body.preferred_protein,
        dinner: body.preferred_protein,
      };
    }

    const defaults: Record<string, string[]> = {
      breakfast: ['Eggs'],
      lunch:     ['Chicken'],
      dinner:    ['Salmon'],
      snack:     ['Halo Top Ice Cream'],
    };

    const selectedProteins: Record<string, string[]> = {
      breakfast: normalizeToArray(rawPreferred.breakfast).length > 0 ? normalizeToArray(rawPreferred.breakfast) : defaults.breakfast,
      lunch:     normalizeToArray(rawPreferred.lunch).length     > 0 ? normalizeToArray(rawPreferred.lunch)     : defaults.lunch,
      dinner:    normalizeToArray(rawPreferred.dinner).length    > 0 ? normalizeToArray(rawPreferred.dinner)    : defaults.dinner,
      snack:     normalizeToArray(rawPreferred.snack).length     > 0 ? normalizeToArray(rawPreferred.snack)     : defaults.snack,
    };

    if (!template_id) {
      return new Response(JSON.stringify({ error: 'template_id is required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Fetch plan metadata
    const { data: plan, error: planError } = await supabase
      .from('template_meal_plans')
      .select('id, name, description, emoji, goal_type')
      .eq('id', template_id)
      .eq('is_published',true)
      .single();

    if (planError || !plan) {
      return new Response(JSON.stringify({ error: 'Template plan not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Determine if this is the "Lean Body with Sweets" plan (name contains 'sweet', case-insensitive).
    // When true, ALL snack items are locked to base_grams and excluded from every scaling step.
    const isSweetPlan = /sweet/i.test(plan.name ?? '');
    console.log(`[TemplatePlan] plan="${plan.name}" isSweetPlan=${isSweetPlan}`);

    // Fetch protein options grouped by meal_type
    const { data: proteinOptionsRaw } = await supabase
      .from('template_protein_options')
      .select('id, protein_name, emoji, meal_type')
      .eq('plan_id', template_id)
      .order('sort_order');

    const proteinOptionsByMeal: Record<string, { id: string; protein_name: string; emoji: string }[]> = {
      breakfast: [],
      lunch: [],
      dinner: [],
      snack: [],
    };
    const proteinOptionsFlat: { id: string; protein_name: string; emoji: string }[] = [];

    for (const opt of (proteinOptionsRaw ?? [])) {
      const entry = { id: opt.id, protein_name: opt.protein_name, emoji: opt.emoji };
      proteinOptionsFlat.push(entry);
      const mealKey = opt.meal_type ?? 'all';
      if (mealKey === 'all') {
        for (const k of Object.keys(proteinOptionsByMeal)) {
          proteinOptionsByMeal[k].push(entry);
        }
      } else if (proteinOptionsByMeal[mealKey]) {
        proteinOptionsByMeal[mealKey].push(entry);
      }
    }

    // Fetch user goals
    let userCalories = 2000;
    let userProtein = 150;
    let userCarbs = 200;
    let userFats = 65;

    if (user_id) {
      const { data: goals, error: goalsError } = await actorClient
        .from('goals')
        .select('daily_calories, protein_g, carbs_g, fats_g')
        .eq('user_id', actorId)
        .eq('is_active', true)
        .order('created_at', { ascending: false })
        .limit(1)
        .single();

      if (goals && !goalsError) {
        userCalories = goals.daily_calories ?? 2000;
        userProtein  = goals.protein_g      ?? 150;
        userCarbs    = goals.carbs_g        ?? 200;
        userFats     = goals.fats_g         ?? 65;
      }
    }

    // Fetch ALL days for this plan so we can select by day_number
    const { data: allDays, error: daysError } = await supabase
      .from('template_meal_plan_days')
      .select('id, day_number')
      .eq('plan_id', template_id)
      .order('day_number');

    if (daysError || !allDays || allDays.length === 0) {
      return new Response(JSON.stringify({ error: 'No days found for this plan' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Select the requested day, falling back to day 1
    let day = allDays[0];
    if (requestedDayNumber !== null) {
      const found = allDays.find((d) => d.day_number === requestedDayNumber);
      if (found) {
        day = found;
      } else {
        console.warn(`[TemplatePlan] day_number=${requestedDayNumber} not found, falling back to day 1`);
      }
    }

    console.log(`[TemplatePlan] Serving day ${day.day_number} (id=${day.id}), requested=${requestedDayNumber}`);

    if (isLinkedProPlan(plan.id)) {
      const {data:linked,error:linkError} = await supabase.from('pro_template_linked_items_v1')
        .select('id,day_id,meal_type,position,food_item_id,food_name_en,food_name_es,base_grams,calories_per_100g,protein_per_100g,carbs_per_100g,fat_per_100g,fiber_per_100g,revision')
        .eq('day_id',day.id);
      if (linkError) return authFailure(503,'linked_pro_unavailable');
      const isSpanish=/^es(?:-|,|;|$)/i.test(req.headers.get('Accept-Language')??'');
      let meals;
      try {
        meals=buildLinkedProMeals({planId:plan.id,dayId:day.id,rows:linked,locale:isSpanish?'es':'en',
          goals:{calories:userCalories,protein_g:userProtein,carbs_g:userCarbs,fats_g:userFats}});
      } catch { return authFailure(503,'linked_pro_unavailable'); }
      return new Response(JSON.stringify({
        id:plan.id,name:plan.name,description:plan.description,emoji:plan.emoji,goal_type:plan.goal_type,
        protein_options:[],protein_options_by_meal:{breakfast:[],lunch:[],dinner:[],snack:[]},
        selected_proteins:{breakfast:[],lunch:[],dinner:[],snack:[]},selected_protein:'',
        user_calories_goal:userCalories,user_protein_goal:userProtein,user_carbs_goal:userCarbs,user_fats_goal:userFats,
        available_days:allDays.map(d=>({id:d.id,day_number:d.day_number})),
        day:{id:day.id,day_number:day.day_number,meals},
      }),{status:200,headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}});
    }

    // Fetch items for the selected day
    const { data: rawItems, error: itemsError } = await supabase
      .from('template_meal_plan_items')
      .select('id, food_name, base_grams, kcal_per_100g, protein_per_100g, carbs_per_100g, fats_per_100g, protein_role, meal_type, food_item_id')
      .eq('day_id', day.id);

    if (itemsError) {
      return new Response(JSON.stringify({ error: 'Failed to fetch items' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Resolve per-meal protein macros
    const mealTypes = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
    type FoodMacros = { id: string; name: string; kcal: number; protein: number; carbs: number; fats: number };
    const proteinDataByMeal: Record<string, FoodMacros[]> = {};

    await Promise.all(
      mealTypes.map(async (mealType) => {
        const proteins = selectedProteins[mealType] ?? [];
        const results: FoodMacros[] = [];
        for (const proteinName of proteins) {
          const data = await lookupFoodMacros(proteinName);
          if (data) {
            results.push(data);
            console.log(`[TemplatePlan] ${mealType} protein[${results.length - 1}] resolved: ${data.name} (${data.kcal} kcal/100g, ${data.protein}g protein/100g)`);
          } else {
            console.warn(`[TemplatePlan] ${mealType} protein "${proteinName}" could not be resolved`);
          }
        }
        proteinDataByMeal[mealType] = results;
      })
    );

    // Build mutable scaling items
    // Track protein slot index per meal for multi-protein support
    const proteinSlotIndex: Record<string, number> = {
      breakfast: 0, lunch: 0, dinner: 0, snack: 0,
    };

    const allItems: ScalingItem[] = (rawItems ?? []).map((item) => {
      const isProteinMain = item.protein_role === 'main_protein' || item.protein_role === 'protein_main';
      const itemMealType = item.meal_type ?? 'snack';

      // Preserve original food_name for non-protein items (protein_role = NULL)
      let foodName      = item.food_name;
      let foodItemId    = item.food_item_id ?? null;
      let kcal100       = Number(item.kcal_per_100g    ?? 0);
      let protein100    = Number(item.protein_per_100g ?? 0);
      let carbs100      = Number(item.carbs_per_100g   ?? 0);
      let fats100       = Number(item.fats_per_100g    ?? 0);

      // ONLY substitute food_name/macros for main_protein items.
      // Items with protein_role = NULL pass through completely unchanged.
      if (isProteinMain) {
        const mealProteins = proteinDataByMeal[itemMealType] ?? [];
        const slotIdx = proteinSlotIndex[itemMealType] ?? 0;
        const proteinData = mealProteins[slotIdx] ?? mealProteins[0] ?? null;

        if (proteinData) {
          foodName   = proteinData.name;
          foodItemId = proteinData.id;
          kcal100    = proteinData.kcal;
          protein100 = proteinData.protein;
          carbs100   = proteinData.carbs;
          fats100    = proteinData.fats;
          console.log(`[TemplatePlan] Substituted ${itemMealType} main_protein slot ${slotIdx}: ${foodName} (${kcal100} kcal/100g)`);
        } else {
          console.warn(`[TemplatePlan] No protein data for ${itemMealType} slot ${slotIdx}, keeping original: ${foodName}`);
        }
        proteinSlotIndex[itemMealType] = slotIdx + 1;
      }
      // else: protein_role is null — food_name stays exactly as stored in DB

      return {
        id:               item.id,
        food_name:        foodName,
        food_item_id:     foodItemId,
        base_grams:       Number(item.base_grams ?? 100),
        kcal_per_100g:    kcal100,
        protein_per_100g: protein100,
        carbs_per_100g:   carbs100,
        fats_per_100g:    fats100,
        protein_role:     item.protein_role ?? null,
        meal_type:        itemMealType,
        _grams:    0,
        _calories: 0,
        _protein:  0,
        _carbs:    0,
        _fats:     0,
      };
    });

    // Add extra proteins when selectedProteins has more entries than main_protein slots
    for (const mealType of mealTypes) {
      const mealProteins = proteinDataByMeal[mealType] ?? [];
      const filledSlots = proteinSlotIndex[mealType] ?? 0;

      if (mealProteins.length <= filledSlots) continue;

      const firstProteinItem = allItems.find(
        (it) => it.meal_type === mealType &&
          (it.protein_role === 'main_protein' || it.protein_role === 'protein_main')
      );
      const referenceGrams = firstProteinItem?.base_grams ?? 150;

      for (let i = filledSlots; i < mealProteins.length; i++) {
        const proteinData = mealProteins[i];
        console.log(`[TemplatePlan] Adding extra ${mealType} protein slot ${i}: ${proteinData.name} (${referenceGrams}g)`);

        const newItem: ScalingItem = {
          id:               `extra-${mealType}-protein-${i}`,
          food_name:        proteinData.name,
          food_item_id:     proteinData.id,
          base_grams:       referenceGrams,
          kcal_per_100g:    proteinData.kcal,
          protein_per_100g: proteinData.protein,
          carbs_per_100g:   proteinData.carbs,
          fats_per_100g:    proteinData.fats,
          protein_role:     'main_protein',
          meal_type:        mealType,
          _grams:    referenceGrams,
          _calories: 0,
          _protein:  0,
          _carbs:    0,
          _fats:     0,
        };
        recalcItem(newItem);
        allItems.push(newItem);
      }
    }

    // ─── SCALING PIPELINE ────────────────────────────────────────────────────
    //
    // For the "Lean Body with Sweets" plan (isSweetPlan=true), ALL snack items
    // are locked to their exact base_grams/macros from the DB in every step.
    // For all other plans, only snack main_protein items (Halo Top, Quest Bar,
    // etc.) are locked.
    //
    // The isLockedSnack(item, isSweetPlan) helper encapsulates this logic.

    // Step 0: Initial proportional scaling.
    const calorieRatio = userCalories / 2000;
    for (const item of allItems) {
      if (isLockedSnack(item, isSweetPlan)) {
        // Fixed serving: always use base_grams, never scale
        item._grams = item.base_grams;
        console.log(`[TemplatePlan] Step0: locked snack "${item.food_name}" (isSweetPlan=${isSweetPlan}) locked to base_grams=${item.base_grams}g`);
      } else {
        item._grams = Math.round(item.base_grams * calorieRatio);
      }
    }
    for (const item of allItems) recalcItem(item);

    // Step 1: Scale protein items to hit userProtein ±10g
    // Locked snack items are excluded.
    const pTarget = userProtein;
    const pMin = pTarget - 10;
    const pMax = pTarget + 10;
    for (let iter = 0; iter < 15; iter++) {
      const tot = sumAll(allItems);
      if (tot.p >= pMin && tot.p <= pMax) break;
      const gap = pTarget - tot.p;
      const protItems = allItems.filter(it => it.protein_per_100g > 10 && !isLockedSnack(it, isSweetPlan));
      if (!protItems.length) break;
      const totalProt = protItems.reduce((s, it) => s + it._protein, 0);
      if (totalProt <= 0) break;
      const damping = 0.7;
      for (const it of protItems) {
        if (it._protein <= 0) continue;
        const share = it._protein / totalProt;
        const itemGap = gap * share * damping;
        const deltaG = (itemGap / it.protein_per_100g) * 100;
        it._grams = Math.max(30, Math.min(500, Math.round(it._grams + deltaG)));
        recalcItem(it);
      }
    }

    // Step 2: Scale fat items to hit userFats ±10g
    // Locked snack items are excluded.
    const fTarget = userFats;
    const fMin = fTarget - 10;
    const fMax = fTarget + 10;
    for (let iter = 0; iter < 15; iter++) {
      const tot = sumAll(allItems);
      if (tot.f >= fMin && tot.f <= fMax) break;
      const gap = fTarget - tot.f;
      const fatItems = allItems.filter(it => it.fats_per_100g > 10 && it.protein_per_100g < 15 && !isLockedSnack(it, isSweetPlan));
      if (!fatItems.length) break;
      const totalFat = fatItems.reduce((s, it) => s + it._fats, 0);
      if (totalFat <= 0) break;
      const damping = 0.7;
      for (const it of fatItems) {
        if (it._fats <= 0) continue;
        const share = it._fats / totalFat;
        const itemGap = gap * share * damping;
        const deltaG = (itemGap / it.fats_per_100g) * 100;
        it._grams = Math.max(5, Math.min(300, Math.round(it._grams + deltaG)));
        recalcItem(it);
      }
    }

    // Step 3: Scale carb items to hit userCalories [-100, +10]
    // Locked snack items are excluded.
    const calMin = userCalories - 100;
    const calMax = userCalories + 10;
    const calTarget = userCalories - 30;
    for (let iter = 0; iter < 15; iter++) {
      const tot = sumAll(allItems);
      if (tot.cal >= calMin && tot.cal <= calMax) break;
      const gap = calTarget - tot.cal;
      let scalable = allItems.filter(it => it.carbs_per_100g > 5 && !isLockedSnack(it, isSweetPlan));
      if (!scalable.length) scalable = allItems.filter(it => it.kcal_per_100g > 0 && !isLockedSnack(it, isSweetPlan));
      if (!scalable.length) break;
      const totalCal = scalable.reduce((s, it) => s + it._calories, 0);
      if (totalCal <= 0) break;
      for (const it of scalable) {
        if (it._calories <= 0) continue;
        const share = it._calories / totalCal;
        const itemGap = gap * share;
        const deltaG = (itemGap / it.kcal_per_100g) * 100;
        it._grams = Math.max(20, Math.min(500, Math.round(it._grams + deltaG)));
        recalcItem(it);
      }
    }

    console.log('[TemplatePlan] scaler result:', sumAll(allItems), 'goals:', { userCalories, userProtein, userFats });

    // Build meal buckets from scaled items
    const meals: Record<string, object[]> = {
      breakfast: [],
      lunch: [],
      dinner: [],
      snack: [],
    };

    for (const item of allItems) {
      const scaled = {
        id:           item.id,
        food_name:    item.food_name,
        food_item_id: item.food_item_id,
        grams:        item._grams,
        calories:     item._calories,
        protein_g:    item._protein,
        carbs_g:      item._carbs,
        fats_g:       item._fats,
        protein_role: item.protein_role,
      };
      const mealKey = item.meal_type ?? 'snack';
      if (meals[mealKey]) {
        meals[mealKey].push(scaled);
      } else {
        meals['snack'].push(scaled);
      }
    }

    const response = {
      id: plan.id,
      name: plan.name,
      description: plan.description,
      emoji: plan.emoji,
      goal_type: plan.goal_type,
      protein_options_by_meal: proteinOptionsByMeal,
      selected_proteins: selectedProteins,
      selected_protein: selectedProteins.lunch?.[0] ?? 'Chicken',
      protein_options: proteinOptionsFlat,
      user_calories_goal: userCalories,
      user_protein_goal: userProtein,
      user_carbs_goal: userCarbs,
      user_fats_goal: userFats,
      // All available days so the UI can build a day picker
      available_days: allDays.map((d) => ({ id: d.id, day_number: d.day_number })),
      day: {
        id: day.id,
        day_number: day.day_number,
        meals,
      },
    };

    return new Response(JSON.stringify(response), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (err) {
    console.error('get-template-plan error:', err);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});

function authFailure(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), { status, headers: {
    'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store',
  } });
}
