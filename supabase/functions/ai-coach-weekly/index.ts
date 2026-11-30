import { stepsByDay } from "./canonicalSteps.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OPENROUTER_API_KEY = Deno.env.get("OPENROUTER_API_KEY")!;
const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const MODEL = "openai/gpt-4o-mini";

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().split("T")[0];
}

function subDays(dateStr: string, days: number): string {
  return addDays(dateStr, -days);
}

function dayOfWeek(dateStr: string): number {
  return new Date(dateStr).getDay(); // 0=Sun, 6=Sat
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    if (req.method !== "POST") return jsonResponse({ error: "Method Not Allowed" }, 405);
    if (!OPENROUTER_API_KEY) return jsonResponse({ error: "OPENROUTER_API_KEY not configured" }, 500);

    const auth = req.headers.get("Authorization") || "";
    if (!auth) return jsonResponse({ error: "Unauthorized" }, 401);
    const token = auth.replace("Bearer ", "");
    const { data: user, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user?.user) return jsonResponse({ error: "Unauthorized", detail: authError?.message }, 401);

    const { data: subscription } = await supabase
      .from("subscriptions")
      .select("status")
      .eq("user_id", user.user.id)
      .maybeSingle();
    if (!subscription || (subscription.status !== "active" && subscription.status !== "trialing")) {
      return jsonResponse({ error: "Subscription Required" }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const today = new Date().toISOString().split("T")[0];
    const weekEnd = body.week_end_date || today;
    const weekStart = subDays(weekEnd, 6);
    const prevWeekEnd = subDays(weekStart, 1);
    const prevWeekStart = subDays(prevWeekEnd, 6);
    const userId = user.user.id;

    // Fetch goals
    const { data: goals } = await supabase
      .from("goals")
      .select("daily_calories, protein_g, carbs_g, fats_g, goal_type, loss_rate_lbs_per_week")
      .eq("user_id", userId)
      .eq("is_active", true)
      .maybeSingle();

    // Fetch this week's meals
    const { data: thisWeekMeals } = await supabase
      .from("meals")
      .select("id, date")
      .eq("user_id", userId)
      .gte("date", weekStart)
      .lte("date", weekEnd);

    // Fetch last week's meals
    const { data: lastWeekMeals } = await supabase
      .from("meals")
      .select("id, date")
      .eq("user_id", userId)
      .gte("date", prevWeekStart)
      .lte("date", prevWeekEnd);

    // Helper: get nutrition for a set of meals
    async function getNutritionForMeals(meals: any[]) {
      if (!meals || meals.length === 0) return [];
      const mealIds = meals.map((m: any) => m.id);
      const { data: items } = await supabase
        .from("meal_items")
        .select("meal_id, calories, protein, carbs, fats")
        .in("meal_id", mealIds)
        .or("is_scheduled.is.null,is_scheduled.eq.false");
      const byDate: Record<string, any> = {};
      for (const meal of meals) {
        if (!byDate[meal.date]) byDate[meal.date] = { date: meal.date, calories: 0, protein: 0, carbs: 0, fats: 0 };
      }
      for (const item of (items || [])) {
        const meal = meals.find((m: any) => m.id === item.meal_id);
        if (meal && byDate[meal.date]) {
          byDate[meal.date].calories += Number(item.calories) || 0;
          byDate[meal.date].protein += Number(item.protein) || 0;
          byDate[meal.date].carbs += Number(item.carbs) || 0;
          byDate[meal.date].fats += Number(item.fats) || 0;
        }
      }
      return Object.values(byDate);
    }

    const [thisWeekNutrition, lastWeekNutrition] = await Promise.all([
      getNutritionForMeals(thisWeekMeals || []),
      getNutritionForMeals(lastWeekMeals || [])
    ]);

    // Weight history for 14 days
    const { data: weightHistory } = await supabase
      .from("check_ins")
      .select("date, weight")
      .eq("user_id", userId)
      .gte("date", prevWeekStart)
      .lte("date", weekEnd)
      .not("weight", "is", null)
      .order("date", { ascending: true });

    // Measurements come from the canonical owner/day row. The default tracker is settings only.
    const [stepResult, stepGoalResult] = await Promise.all([
      supabase.from("check_ins").select("date, steps").eq("user_id", userId)
        .gte("date", weekStart).lte("date", weekEnd).not("steps", "is", null),
      supabase.from("trackers").select("goal_value").eq("user_id", userId)
        .eq("is_default", true).ilike("name", "steps").limit(1).maybeSingle(),
    ]);
    if (stepResult.error || stepGoalResult.error) throw new Error("coach_steps_unavailable");
    const stepGoal = Number(stepGoalResult.data?.goal_value) || 0;
    const stepValues = Object.values(stepsByDay(stepResult.data ?? []));
    const avgSteps = stepValues.length > 0
      ? Math.round(stepValues.reduce((sum, value) => sum + value, 0) / stepValues.length) : 0;
    const daysStepsGoalMet = stepGoal > 0 ? stepValues.filter(value => value >= stepGoal).length : 0;

    // Compute this week stats
    const calGoal = goals?.daily_calories || 0;
    const protGoal = goals?.protein_g || 0;

    function avg(arr: number[]) { return arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }

    const thisWeekCals = thisWeekNutrition.map((d: any) => d.calories);
    const thisWeekProt = thisWeekNutrition.map((d: any) => d.protein);
    const lastWeekCals = lastWeekNutrition.map((d: any) => d.calories);
    const lastWeekProt = lastWeekNutrition.map((d: any) => d.protein);

    const avgCalThis = Math.round(avg(thisWeekCals));
    const avgCalLast = Math.round(avg(lastWeekCals));
    const avgProtThis = Math.round(avg(thisWeekProt));
    const avgProtLast = Math.round(avg(lastWeekProt));

    const daysOverCal = thisWeekCals.filter((c: number) => c > calGoal).length;
    const daysProtMet = thisWeekProt.filter((p: number) => p >= protGoal).length;
    const daysLogged = thisWeekNutrition.length;

    // Weekend vs weekday
    const weekendCals = thisWeekNutrition.filter((d: any) => [0, 6].includes(dayOfWeek(d.date))).map((d: any) => d.calories);
    const weekdayCals = thisWeekNutrition.filter((d: any) => ![0, 6].includes(dayOfWeek(d.date))).map((d: any) => d.calories);
    const avgWeekendCal = Math.round(avg(weekendCals));
    const avgWeekdayCal = Math.round(avg(weekdayCals));

    // Weight averages
    const thisWeekWeights = (weightHistory || []).filter((w: any) => w.date >= weekStart).map((w: any) => Number(w.weight));
    const lastWeekWeights = (weightHistory || []).filter((w: any) => w.date < weekStart).map((w: any) => Number(w.weight));
    const thisWeekWeightAvg = thisWeekWeights.length > 0 ? Math.round(avg(thisWeekWeights) * 10) / 10 : null;
    const lastWeekWeightAvg = lastWeekWeights.length > 0 ? Math.round(avg(lastWeekWeights) * 10) / 10 : null;
    const weightChange = thisWeekWeightAvg !== null && lastWeekWeightAvg !== null
      ? Math.round((thisWeekWeightAvg - lastWeekWeightAvg) * 100) / 100
      : null;

    // Determine on_track
    const goalType = goals?.goal_type || "lose";
    let onTrack = false;
    if (goalType === "lose") {
      onTrack = avgCalThis <= calGoal && avgProtThis >= protGoal * 0.85 && (weightChange === null || weightChange <= 0);
    } else if (goalType === "gain") {
      onTrack = avgCalThis >= calGoal * 0.95 && avgProtThis >= protGoal * 0.85 && (weightChange === null || weightChange >= 0);
    } else {
      onTrack = Math.abs(avgCalThis - calGoal) <= calGoal * 0.1;
    }

    const prompt = `You are a body transformation coach. Generate a weekly progress review.

This week (${weekStart} to ${weekEnd}) vs last week (${prevWeekStart} to ${prevWeekEnd}):
- Avg calories: ${avgCalThis} vs ${avgCalLast} (goal: ${calGoal})
- Avg protein: ${avgProtThis}g vs ${avgProtLast}g (goal: ${protGoal}g)
- Avg steps: ${avgSteps} vs N/A (goal: ${stepGoal})
- Days over calorie goal: ${daysOverCal}/7
- Days protein goal met: ${daysProtMet}/7
- Days steps goal met: ${daysStepsGoalMet}/7
- Days logged: ${daysLogged}/7
- Weekend avg calories: ${avgWeekendCal} vs weekday avg: ${avgWeekdayCal}
- Weight this week avg: ${thisWeekWeightAvg !== null ? thisWeekWeightAvg : "no data"} vs last week avg: ${lastWeekWeightAvg !== null ? lastWeekWeightAvg : "no data"} (change: ${weightChange !== null ? weightChange : "N/A"})
- User's goal: ${goalType} ${goals?.loss_rate_lbs_per_week ? goals.loss_rate_lbs_per_week + " lbs/week" : ""}

Structure your response as:
### What went well
### What limited progress
### Are you on track?
### Main focus for next week
### Plan adjustment needed? (yes/no + reason)
### Updated goal projection`;

    const llmRes = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${OPENROUTER_API_KEY}`,
        "Content-Type": "application/json",
        "HTTP-Referer": SUPABASE_URL,
        "X-Title": "Macro Goal AI Coach"
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.7,
        max_tokens: 800
      })
    });

    if (!llmRes.ok) {
      const errText = await llmRes.text();
      return jsonResponse({ error: "LLM error", detail: errText }, 502);
    }

    const llmJson = await llmRes.json();
    const review = llmJson?.choices?.[0]?.message?.content || "";

    return jsonResponse({
      review,
      week_start: weekStart,
      week_end: weekEnd,
      on_track: onTrack,
      avg_calories: avgCalThis,
      avg_protein: avgProtThis,
      avg_steps: avgSteps,
      weight_change: weightChange,
      days_logged: daysLogged
    });

  } catch (e: any) {
    return jsonResponse({ error: "Internal Server Error", detail: e.message }, 500);
  }
});
