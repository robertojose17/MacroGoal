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

function subDays(dateStr: string, days: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() - days);
  return d.toISOString().split("T")[0];
}

function dayOfWeek(dateStr: string): number {
  return new Date(dateStr).getDay();
}

async function generateAlertMessage(patternType: string, data: Record<string, any>): Promise<{ message: string; action: string | null }> {
  const prompts: Record<string, string> = {
    protein_missed: `The user missed their protein goal on ${data.days_missed} of the last 7 days. Their goal is ${data.goal}g/day, they averaged ${data.avg}g. Write a specific, actionable 1-sentence notification (not generic). Include the exact gap.`,
    calories_exceeded: `The user exceeded their calorie goal on ${data.days_exceeded} of the last 7 days. Goal: ${data.goal} kcal, they averaged ${data.avg} kcal. Write a specific, actionable 1-sentence notification.`,
    late_night_eating: `The user consumed ${data.pct}% of their daily calories after 8pm on average. Write a specific, actionable 1-sentence notification about late-night eating patterns.`,
    weekend_overeating: `The user's weekend average calories (${data.weekend_avg}) are ${data.pct}% higher than their weekday average (${data.weekday_avg}). Write a specific, actionable 1-sentence notification.`,
    declining_steps: `The user's average steps this week (${data.this_week}) are ${data.pct}% lower than last week (${data.last_week}). Goal: ${data.goal}. Write a specific, actionable 1-sentence notification.`,
    incomplete_logging: `The user only logged ${data.days_logged} of the last 7 days. Write a specific, motivating 1-sentence notification about consistent logging.`,
    fast_weight_loss: `The user is losing weight at ${data.rate} per week, which exceeds the safe threshold of 1.5% body weight. Current weight: ${data.current_weight}. Write a specific, caring 1-sentence notification.`,
    possible_plateau: `The user's weight has changed by only ${data.change} over 14 days despite ${data.adherence_pct}% calorie adherence. Write a specific, actionable 1-sentence notification about a possible plateau.`,
    approaching_goal: `The user is only ${data.gap} away from their goal weight of ${data.goal_weight}. Write a specific, motivating 1-sentence notification.`,
    stopped_weighing: `The user hasn't logged their weight in ${data.days_since} days. Write a specific, encouraging 1-sentence notification to weigh in.`,
    low_app_activity: `The user hasn't logged any meals in ${data.days_since} days. Write a specific, re-engaging 1-sentence notification.`
  };

  const prompt = prompts[patternType] || `Generate a specific notification for pattern: ${patternType}`;

  const res = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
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
      max_tokens: 100
    })
  });

  if (!res.ok) return { message: `Pattern detected: ${patternType}`, action: null };
  const json = await res.json();
  const message = json?.choices?.[0]?.message?.content?.trim() || `Pattern detected: ${patternType}`;

  const actions: Record<string, string> = {
    protein_missed: "open_food_search",
    calories_exceeded: "open_daily_log",
    late_night_eating: "open_daily_log",
    weekend_overeating: "open_weekly_review",
    declining_steps: "open_tracker",
    incomplete_logging: "open_daily_log",
    fast_weight_loss: "open_coach",
    possible_plateau: "open_coach",
    approaching_goal: "open_check_in",
    stopped_weighing: "open_check_in",
    low_app_activity: "open_daily_log"
  };

  return { message, action: actions[patternType] || null };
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

    const userId = user.user.id;
    const today = new Date().toISOString().split("T")[0];
    const day7ago = subDays(today, 6);
    const day14ago = subDays(today, 13);
    const day3ago = subDays(today, 2);

    // Fetch goals
    const { data: goals } = await supabase
      .from("goals")
      .select("daily_calories, protein_g, goal_type")
      .eq("user_id", userId)
      .eq("is_active", true)
      .maybeSingle();

    // Fetch user profile
    const { data: profile } = await supabase
      .from("users")
      .select("goal_weight")
      .eq("id", userId)
      .maybeSingle();

    // Fetch last 14 days meals
    const { data: meals14 } = await supabase
      .from("meals")
      .select("id, date")
      .eq("user_id", userId)
      .gte("date", day14ago)
      .lte("date", today);

    // Fetch meal items for those meals
    let nutritionByDate: Record<string, { calories: number; protein: number; logged_at?: string }> = {};
    if (meals14 && meals14.length > 0) {
      const mealIds = meals14.map((m: any) => m.id);
      const { data: items } = await supabase
        .from("meal_items")
        .select("meal_id, calories, protein, logged_at")
        .in("meal_id", mealIds)
        .or("is_scheduled.is.null,is_scheduled.eq.false");
      for (const meal of meals14) {
        if (!nutritionByDate[meal.date]) nutritionByDate[meal.date] = { calories: 0, protein: 0 };
      }
      for (const item of (items || [])) {
        const meal = meals14.find((m: any) => m.id === item.meal_id);
        if (meal && nutritionByDate[meal.date]) {
          nutritionByDate[meal.date].calories += Number(item.calories) || 0;
          nutritionByDate[meal.date].protein += Number(item.protein) || 0;
        }
      }
    }

    // Fetch weight history 14 days
    const { data: weightHistory } = await supabase
      .from("check_ins")
      .select("date, weight")
      .eq("user_id", userId)
      .gte("date", day14ago)
      .lte("date", today)
      .not("weight", "is", null)
      .order("date", { ascending: true });

    // Measurements come from the canonical owner/day row. The default tracker is settings only.
    const [stepResult, stepGoalResult] = await Promise.all([
      supabase.from("check_ins").select("date, steps").eq("user_id", userId)
        .gte("date", day14ago).lte("date", today).not("steps", "is", null),
      supabase.from("trackers").select("goal_value").eq("user_id", userId)
        .eq("is_default", true).ilike("name", "steps").limit(1).maybeSingle(),
    ]);
    if (stepResult.error || stepGoalResult.error) throw new Error("coach_steps_unavailable");
    const stepGoal = Number(stepGoalResult.data?.goal_value) || 0;
    const stepsByDate = stepsByDay(stepResult.data ?? []);

    // Helper: get dates in range
    function getDatesInRange(start: string, end: string): string[] {
      const dates: string[] = [];
      let current = new Date(start);
      const endDate = new Date(end);
      while (current <= endDate) {
        dates.push(current.toISOString().split("T")[0]);
        current.setDate(current.getDate() + 1);
      }
      return dates;
    }

    const last7Dates = getDatesInRange(day7ago, today);
    const last14Dates = getDatesInRange(day14ago, today);
    const prevWeek7Dates = getDatesInRange(day14ago, subDays(day7ago, 1));

    const calGoal = goals?.daily_calories || 0;
    const protGoal = goals?.protein_g || 0;

    // Detected patterns
    const detectedPatterns: Array<{ type: string; severity: "info" | "warning" | "critical"; data: Record<string, any> }> = [];

    // 1. protein_missed — protein goal missed on 5+ of last 7 days
    if (protGoal > 0) {
      const protMissedDays = last7Dates.filter(d => (nutritionByDate[d]?.protein || 0) < protGoal).length;
      if (protMissedDays >= 5) {
        const avgProt = Math.round(last7Dates.reduce((sum, d) => sum + (nutritionByDate[d]?.protein || 0), 0) / last7Dates.length);
        detectedPatterns.push({ type: "protein_missed", severity: "warning", data: { days_missed: protMissedDays, goal: protGoal, avg: avgProt } });
      }
    }

    // 2. calories_exceeded — calorie goal exceeded on 5+ of last 7 days
    if (calGoal > 0) {
      const calExceededDays = last7Dates.filter(d => (nutritionByDate[d]?.calories || 0) > calGoal).length;
      if (calExceededDays >= 5) {
        const avgCal = Math.round(last7Dates.reduce((sum, d) => sum + (nutritionByDate[d]?.calories || 0), 0) / last7Dates.length);
        detectedPatterns.push({ type: "calories_exceeded", severity: "warning", data: { days_exceeded: calExceededDays, goal: calGoal, avg: avgCal } });
      }
    }

    // 3. weekend_overeating — weekend avg >20% higher than weekday avg
    const weekendCals = last14Dates.filter(d => [0, 6].includes(dayOfWeek(d)) && nutritionByDate[d]).map(d => nutritionByDate[d].calories);
    const weekdayCals = last14Dates.filter(d => ![0, 6].includes(dayOfWeek(d)) && nutritionByDate[d]).map(d => nutritionByDate[d].calories);
    if (weekendCals.length > 0 && weekdayCals.length > 0) {
      const weekendAvg = weekendCals.reduce((a, b) => a + b, 0) / weekendCals.length;
      const weekdayAvg = weekdayCals.reduce((a, b) => a + b, 0) / weekdayCals.length;
      if (weekdayAvg > 0 && weekendAvg > weekdayAvg * 1.2) {
        const pct = Math.round(((weekendAvg - weekdayAvg) / weekdayAvg) * 100);
        detectedPatterns.push({ type: "weekend_overeating", severity: "info", data: { weekend_avg: Math.round(weekendAvg), weekday_avg: Math.round(weekdayAvg), pct } });
      }
    }

    // 4. declining_steps
    if (stepGoal > 0) {
      const thisWeekSteps = last7Dates.filter(d => stepsByDate[d] !== undefined).map(d => stepsByDate[d]);
      const lastWeekSteps = prevWeek7Dates.filter(d => stepsByDate[d] !== undefined).map(d => stepsByDate[d]);
      const thisAvg = thisWeekSteps.length ? thisWeekSteps.reduce((a, b) => a + b, 0) / thisWeekSteps.length : null;
      const lastAvg = lastWeekSteps.length ? lastWeekSteps.reduce((a, b) => a + b, 0) / lastWeekSteps.length : null;
      if (lastAvg !== null && lastAvg > 0 && thisAvg !== null && thisAvg < lastAvg * 0.8) {
        const pct = Math.round(((lastAvg - thisAvg) / lastAvg) * 100);
        detectedPatterns.push({ type: "declining_steps", severity: "warning", data: { this_week: Math.round(thisAvg), last_week: Math.round(lastAvg), pct, goal: stepGoal } });
      }
    }

    // 5. incomplete_logging — logged <4 of last 7 days
    const daysLoggedLast7 = last7Dates.filter(d => nutritionByDate[d] && nutritionByDate[d].calories > 0).length;
    if (daysLoggedLast7 < 4) {
      detectedPatterns.push({ type: "incomplete_logging", severity: "warning", data: { days_logged: daysLoggedLast7 } });
    }

    // 6. fast_weight_loss — losing >1.5% body weight per week
    const currentWeight = Number(weightHistory?.at(-1)?.weight) || null;
    if (currentWeight && weightHistory && weightHistory.length >= 4) {
      const recentWeights = weightHistory.slice(-7).map((w: any) => Number(w.weight));
      const olderWeights = weightHistory.slice(0, 7).map((w: any) => Number(w.weight));
      if (recentWeights.length > 0 && olderWeights.length > 0) {
        const recentAvg = recentWeights.reduce((a, b) => a + b, 0) / recentWeights.length;
        const olderAvg = olderWeights.reduce((a, b) => a + b, 0) / olderWeights.length;
        const weeklyLoss = olderAvg - recentAvg;
        const weeklyLossPct = (weeklyLoss / olderAvg) * 100;
        if (weeklyLossPct > 1.5) {
          detectedPatterns.push({ type: "fast_weight_loss", severity: "critical", data: { rate: Math.round(weeklyLoss * 100) / 100, current_weight: currentWeight } });
        }
      }
    }

    // 7. possible_plateau — weight change <0.1 over 14 days despite calorie adherence
    if (weightHistory && weightHistory.length >= 6) {
      const allWeights = weightHistory.map((w: any) => Number(w.weight));
      const firstWeight = allWeights[0];
      const lastWeight = allWeights[allWeights.length - 1];
      const totalChange = Math.abs(lastWeight - firstWeight);
      const daysAdherent = last14Dates.filter(d => calGoal > 0 && nutritionByDate[d] && nutritionByDate[d].calories <= calGoal * 1.05).length;
      const adherencePct = Math.round((daysAdherent / last14Dates.length) * 100);
      if (totalChange < 0.1 && adherencePct >= 70) {
        detectedPatterns.push({ type: "possible_plateau", severity: "info", data: { change: Math.round(totalChange * 100) / 100, adherence_pct: adherencePct } });
      }
    }

    // 8. approaching_goal
    const goalWeight = profile?.goal_weight ? Number(profile.goal_weight) : null;
    if (currentWeight && goalWeight) {
      const gap = Math.abs(currentWeight - goalWeight);
      if (gap <= 5) {
        detectedPatterns.push({ type: "approaching_goal", severity: "info", data: { gap: Math.round(gap * 10) / 10, goal_weight: goalWeight } });
      }
    }

    // 9. stopped_weighing — no weigh-in in last 7 days
    const lastWeighIn = weightHistory && weightHistory.length > 0 ? weightHistory[weightHistory.length - 1].date : null;
    if (!lastWeighIn || lastWeighIn < day7ago) {
      const daysSince = lastWeighIn
        ? Math.round((new Date(today).getTime() - new Date(lastWeighIn).getTime()) / 86400000)
        : 7;
      detectedPatterns.push({ type: "stopped_weighing", severity: "info", data: { days_since: daysSince } });
    }

    // 10. low_app_activity — no meal logged in last 3 days
    const recentDates = getDatesInRange(day3ago, today);
    const hasRecentLog = recentDates.some(d => nutritionByDate[d] && nutritionByDate[d].calories > 0);
    if (!hasRecentLog) {
      const lastLogDate = Object.keys(nutritionByDate).filter(d => nutritionByDate[d].calories > 0).sort().pop();
      const daysSince = lastLogDate
        ? Math.round((new Date(today).getTime() - new Date(lastLogDate).getTime()) / 86400000)
        : 3;
      detectedPatterns.push({ type: "low_app_activity", severity: "warning", data: { days_since: daysSince } });
    }

    // Generate LLM messages for each detected pattern (in parallel, max 5 at once)
    const alerts = await Promise.all(
      detectedPatterns.map(async (pattern) => {
        const { message, action } = await generateAlertMessage(pattern.type, pattern.data);
        return {
          type: pattern.type,
          severity: pattern.severity,
          message,
          action
        };
      })
    );

    return jsonResponse({
      alerts,
      analyzed_at: new Date().toISOString()
    });

  } catch (e: any) {
    return jsonResponse({ error: "Internal Server Error", detail: e.message }, 500);
  }
});
