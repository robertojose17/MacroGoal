import { isReviewedFeatureEnabled, isReviewedReleaseAcknowledged } from "../_shared/reviewed-feature-release.mjs";
import { reviewedFoodEdge, readReviewedFoodEdge } from "./onboarding-preview/reviewed-food-edge.mjs";
import {saveReviewedBeforeCalendar} from "./onboarding-preview/reviewed-save-for-calendar.mjs";
import { saveReviewedDaily } from "./onboarding-preview/reviewed-daily-save.mjs";
import { lookupReservedDaily } from "./onboarding-preview/reviewed-daily-lookup.mjs";
import {reviewedStyleEligibility} from "./onboarding-preview/reviewed-style-eligibility.mjs";
import { reviewedDailyRoute } from "./onboarding-preview/reviewed-daily-route.mjs";
import { readApprovedDailyCatalog } from "./onboarding-preview/approved-daily-registry.mjs";
import { reviewedGroceryEdge } from "./onboarding-preview/reviewed-grocery-edge.mjs";
import { reviewedCalendarEdge, reviewedCalendarRoutes } from "./onboarding-preview/reviewed-calendar-edge.mjs";
import { readV2Active } from "../sync-subscription/v2-positive.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { ingredientChoicesFor, mealReplacementSlot, verifyGeneratedMenu } from "../_shared/menuNutritionVerified.mjs";
import { createClient } from "npm:@supabase/supabase-js@2";
import { NutritionGoalContextError, readNutritionGoalSnapshot, recheckNutritionGoalSnapshot, requireMatchingGoalSnapshot } from "../_shared/nutrition-goal-snapshot.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OPENROUTER_API_KEY = Deno.env.get("OPENROUTER_API_KEY")!;
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

/** Numeric provider receipts only: never log prompts, account data or credentials. */
function logProviderUsage(data: any, purpose: string, parentId?: string): void {
  const safeId = (value: unknown) => typeof value === "string" && /^gen-[A-Za-z0-9_-]{1,180}$/.test(value) ? value : null;
  const nonnegative = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  console.log("[generation-usage]", JSON.stringify({
    purpose, generation_id: safeId(data?.id), parent_generation_id: safeId(parentId),
    cost_usd: nonnegative(data?.usage?.cost),
    prompt_tokens: nonnegative(data?.usage?.prompt_tokens), completion_tokens: nonnegative(data?.usage?.completion_tokens),
  }));
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function buildPrompt(goals: unknown, prefs: {dietary_restrictions?:string[]}|null, replacement: string|null) {
  return `Design ${replacement ? "one replacement meal in slot "+replacement : "a full-day menu with breakfast, lunch, dinner and snack"}.
Use ONLY listed ingredient IDs, exact bilingual names, and realistic grams of the listed preparation. Never use brand names, unknown IDs, an ingredient in a different preparation, or extra unlisted ingredients. Respect user dietary preferences. If infeasible return {"unavailable":true}.
${replacement ? "Do not claim to meet full-day goals for a single replacement." : "Aim close to these verified daily goals: "+JSON.stringify(goals)}
Preferences: ${JSON.stringify(prefs)}
Ingredient list (ID | English | Spanish | grams range | kcal and g protein/carbs/fat per 100g):
${ingredientChoicesFor(prefs?.dietary_restrictions)}
Return JSON only. Each slot is {"items":[{"name":"exact listed name","usda_fdc_id":"ID","serving_size":140,"serving_unit":"g"}]}.
The backend computes the nutrition; do not return calories or macros.`;
}

const diagnosticConflictCodes = new Set(['goal_changed','active_goal_unavailable','preferences_changed','unsupported_saved_restriction','invalid_saved_food_preferences','verified_plan_unavailable','reviewed_snapshot_not_save_ready','reviewed_calendar_context_changed','reviewed_plan_not_saved','timezone_required','reviewed_food_unavailable','reviewed_plan_deleted']);
function jsonResp(body: any, status = 200) {
  if(status===409) console.warn(JSON.stringify({event:'meal_plan_conflict',code:diagnosticConflictCodes.has(body?.error)?body.error:'other_conflict'}));
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    if (req.method !== "POST") return jsonResp({ error: "Method Not Allowed" }, 405);
    if (!isReviewedReleaseAcknowledged(name=>Deno.env.get(name)) && !OPENROUTER_API_KEY) return jsonResp({error:"No OPENROUTER_API_KEY"},500);

    const auth = req.headers.get("Authorization") || "";
    if (!auth) return jsonResp({ error: "Unauthorized" }, 401);
    const { data: user, error: authErr } = await supabase.auth.getUser(
      auth.replace("Bearer ", "")
    );
    if (authErr || !user?.user) return jsonResp({ error: "Unauthorized" }, 401);

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResp({ error: "Invalid JSON" }, 400);

    if (body.entrypoint === "reviewed_style_eligibility") {
      if (!isReviewedFeatureEnabled(name=>Deno.env.get(name),"REVIEWED_DAILY_ENABLED")) return jsonResp({error:"verified_catalog_unavailable"},503);
      return reviewedStyleEligibility({body,reply:jsonResp,
        readCatalog:(language:string)=>readApprovedDailyCatalog(supabase,language)});
    }
    if (body.entrypoint === "reviewed_food_confirm") {
      const out = await reviewedFoodEdge({owner:user.user.id,body,serviceDb:supabase,
        enabled:isReviewedFeatureEnabled(name=>Deno.env.get(name),"REVIEWED_FOOD_CONFIRM_ENABLED")});
      return jsonResp(out.body,out.status);
    }
    if (body.entrypoint === "reviewed_food_read") {
      const out = await readReviewedFoodEdge({owner:user.user.id,body,serviceDb:supabase,
        enabled:isReviewedFeatureEnabled(name=>Deno.env.get(name),"REVIEWED_FOOD_READ_ENABLED")});
      return jsonResp(out.body,out.status);
    }
    const verifiedPremium = () => readV2Active(user.user.id, Deno.env.get("REVENUECAT_API_KEY_V2") ?? "");
    if (body.entrypoint === "reviewed_grocery_sources") {
      const out = await reviewedGroceryEdge({owner:user.user.id,body,serviceDb:supabase,verifiedPremium,
        enabled:isReviewedFeatureEnabled(name=>Deno.env.get(name),"REVIEWED_GROCERY_ENABLED")});
      return jsonResp(out.body,out.status);
    }
    if (reviewedCalendarRoutes.has(body.entrypoint)) {
      const out = await reviewedCalendarEdge({
        authOwner:user.user.id, body, serviceDb:supabase, verifiedPremium, enabled: isReviewedFeatureEnabled(name=>Deno.env.get(name),"REVIEWED_CALENDAR_ENABLED"),
      });
      return jsonResp(out.body, out.status);
    }
    if (body.entrypoint === "reviewed_daily_save_for_calendar") {
      const out=await saveReviewedBeforeCalendar({owner:user.user.id,body,serviceDb:supabase,verifiedPremium,
        enabled:isReviewedFeatureEnabled(name=>Deno.env.get(name),"REVIEWED_DAILY_SAVE_ENABLED") &&
          isReviewedFeatureEnabled(name=>Deno.env.get(name),"REVIEWED_CALENDAR_ENABLED")});
      return jsonResp(out.body,out.status);
    }
    if (body.entrypoint === "reviewed_daily_save") {
      return saveReviewedDaily({owner:user.user.id,body,reply:jsonResp,serviceDb:supabase,verifiedPremium,
        enabled:isReviewedFeatureEnabled(name=>Deno.env.get(name),"REVIEWED_DAILY_SAVE_ENABLED")});
    }
    if (body.entrypoint === "onboarding_resume" || body.entrypoint === "onboarding_unlock") {
      if (!isReviewedFeatureEnabled(name=>Deno.env.get(name),"REVIEWED_DAILY_ENABLED")) return jsonResp({error:"verified_plan_unavailable"},503);
      return lookupReservedDaily({owner:user.user.id,body,reply:jsonResp,serviceDb:supabase,verifiedPremium});
    }

    const messages: any[] = Array.isArray(body.messages) ? body.messages.filter((m: any) => m?.role === "user" && typeof m?.content === "string").slice(-8) : [];
    const replacement = mealReplacementSlot(messages);
    // Goal reads use the verified caller's JWT and RLS, not the catalog service client.
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!anonKey) return jsonResp({ error: "configuration_error" }, 503);
    const goalDb = createClient(SUPABASE_URL, anonKey, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const goal = await readNutritionGoalSnapshot(goalDb, user.user.id);
    requireMatchingGoalSnapshot(goal, body.expected_goal);
    if (Object.hasOwn(body, "reviewed_daily_contract")) {
      if (!isReviewedFeatureEnabled(name=>Deno.env.get(name),"REVIEWED_DAILY_ENABLED")) return jsonResp({error:"verified_plan_unavailable"},503);
      return await reviewedDailyRoute({
        body, owner: user.user.id, goal, reply: jsonResp,
        readProfile: async () => {
          const result = await goalDb.from("users")
            .select("dietary_restrictions, protein_preferences, recipe_styles, disliked_foods")
            .eq("id", user.user.id).maybeSingle();
          return result.error ? null : result.data;
        },
        recheckGoal: () => recheckNutritionGoalSnapshot(goalDb, user.user.id, goal),
        readCatalog: (language: string) => readApprovedDailyCatalog(supabase, language),
        hasVerifiedEntitlement: verifiedPremium,
        serviceDb: supabase,
      });
    }
    if (!OPENROUTER_API_KEY) return jsonResp({ error: "No OPENROUTER_API_KEY" }, 500);
    const userGoals = { daily_calories: goal.daily_calories, daily_protein: goal.protein_g,
      daily_carbs: goal.carbs_g, daily_fats: goal.fats_g, daily_fiber: goal.fiber_g };
    const userPreferences = body.userPreferences || null;

    if (!messages.length) return jsonResp({ error: "messages required" }, 400);

    const languageInstruction = "LANGUAGE: Detect the language the user is writing in and always respond in that same language. If the user writes in Spanish, respond in Spanish. If the user writes in English, respond in English. Match the user's language naturally on every message, just like a real bilingual coach would.";

    const systemPrompt = `${languageInstruction}\n\n${buildPrompt(userGoals, userPreferences,replacement)}\nDaily carbohydrate target: ${userGoals.daily_carbs}g. Daily fiber target: ${userGoals.daily_fiber}g.`;
    const apiMessages = [
      { role: "system", content: systemPrompt },
      ...messages.map((m: any) => ({ role: m.role, content: m.content })),
    ];

    console.log("[MealPlan] calling provider for verified menu draft");
    const started = performance.now();

    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OPENROUTER_API_KEY}`,
        "Content-Type": "application/json",
        "HTTP-Referer": SUPABASE_URL,
        "X-Title": "Macro Goal Meal Planner",
      },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        messages: apiMessages,
        temperature: 0.85,
        max_tokens: 4000,
        response_format: { type: "json_object" },
      }),
    });

    if (!res.ok) {
      console.error("[MealPlan] provider error", res.status);
      return jsonResp({ error: "provider_error" }, 502);
    }

    const json = await res.json();
    logProviderUsage(json, "meal-plan");
    if (json?.choices?.[0]?.finish_reason === "length") {
      console.error("[MealPlan] output truncated");
    }

    const raw = json?.choices?.[0]?.message?.content ?? "";
    if (!raw) return jsonResp({ error: "Empty response" }, 502);

    let planData: any;
    try {
      planData = JSON.parse(raw);
    } catch {
      console.error("[MealPlan] invalid model JSON");
      return jsonResp({ error: "Invalid JSON from AI" }, 502);
    }

    const duration_ms = Math.round(performance.now() - started);
    console.log("[MealPlan] GPT done in", duration_ms, "ms");

    await recheckNutritionGoalSnapshot(goalDb, user.user.id, goal);

    const language=String(body.language ?? "en").toLowerCase().startsWith("es")?"es":"en";
    const checked=verifyGeneratedMenu(planData,userGoals,{language,replace:replacement,restrictions:userPreferences?.dietary_restrictions,fit:true});
    await recheckNutritionGoalSnapshot(goalDb,user.user.id,goal);
    const ready=!!checked && (replacement!==null || checked.validation===true);
    return jsonResp({
      goal_snapshot:goal,readyToSave:ready,validation_passed:checked?.validation ?? null,
      nutrition_status:!checked?"unverified":replacement?"verified_replacement":ready?"verified":"outside_targets",
      nutrition_deltas:checked?.distances ?? null, nutrition_totals:checked?.totals ?? null,
      ...(ready ? {planData:checked?.plan}:{}),
      message:ready ? (language==="es"?"Tu menú está listo.":"Your menu is ready.") :
        language==="es"?"No pude verificar un menú que cuadrara con tus metas.":"I couldn’t verify a menu that fits your targets.",
      duration_ms,
    });
  } catch (e: any) {
    if (e instanceof NutritionGoalContextError) return jsonResp({ error: e.code }, e.status);
    console.error("[MealPlan] unhandled error:", e.message);
    return jsonResp({ error: "Internal Server Error", detail: String(e.message) }, 500);
  }
});
