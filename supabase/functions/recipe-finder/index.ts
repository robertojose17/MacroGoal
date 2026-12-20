import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { Buffer } from "node:buffer";
import { createClient } from "npm:@supabase/supabase-js@2";
import { NutritionGoalContextError, readNutritionGoalSnapshot, recheckNutritionGoalSnapshot, requireMatchingGoalSnapshot, type NutritionGoalSnapshot } from "../_shared/nutrition-goal-snapshot.ts";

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

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

async function generateAIImage(recipe: { id: string; title?: string; name?: string; description?: string | null; ingredients?: any[]; instructions?: any[] }, options: { replaceExisting?: boolean; parentGenerationId?: string } = {}): Promise<string | null> {
  try {
    // Do not regenerate images for duplicates returned by a new search.
    if (!options.replaceExisting) {
      const { data: current, error: readError } = await supabase.from("recipes").select("image_url").eq("id", recipe.id).single();
      if (readError) { console.error("[generateAIImage] recipe read failed:", recipe.id); return null; }
      if (current?.image_url) return current.image_url;
    }
    // Search responses use `name`; stored recipes use `title`.
    const recipeTitle = (typeof recipe.title === "string" ? recipe.title.trim() : "")
      || (typeof recipe.name === "string" ? recipe.name.trim() : "");
    if (!recipeTitle) { console.error("[generateAIImage] missing recipe title:", recipe.id); return null; }
    const ingredients = (Array.isArray(recipe.ingredients) ? recipe.ingredients : [])
      .slice(0, 5).map((i: any) => i.name ?? i.ingredient ?? String(i)).filter(Boolean).join(", ");
    const steps = (Array.isArray(recipe.instructions) ? recipe.instructions : [])
      .slice(0, 2).map((s: any) => typeof s === "string" ? s : s.text ?? s.description ?? String(s)).filter(Boolean).join(". ");
    const t = recipeTitle.toLowerCase();
    let visualGuide = "served on a white ceramic plate";
    if (/smoothie|frappe|shake|drink|juice|latte|coffee|tea/.test(t)) visualGuide = "served in a tall glass with a straw, showing the liquid drink";
    else if (/salad/.test(t)) visualGuide = "served in a bowl, showing the mixed salad with all ingredients visible";
    else if (/soup|stew|chili|broth/.test(t)) visualGuide = "served in a deep bowl, showing the liquid broth with ingredients";
    else if (/bowl/.test(t)) visualGuide = "served in a bowl, showing all components arranged";
    else if (/cake|cookie|brownie|ice cream|dessert|pudding|pie/.test(t)) visualGuide = "plated on a white dessert plate";
    const prompt = `Professional food photography of the FINAL PREPARED DISH: "${recipeTitle}". ${recipe.description ?? ""}. Main ingredients: ${ingredients}. The dish is ${visualGuide}. Cooking context: ${steps.slice(0, 150)}. Shot from above or 45-degree angle, natural window lighting, appetizing, Michelin star quality, photorealistic. IMPORTANT: Show the COMPLETE FINISHED DISH as served, not raw ingredients.`;
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "google/gemini-2.5-flash-image", messages: [{ role: "user", content: prompt }], modalities: ["image"], max_tokens: 500 }),
    });
    if (!res.ok) {
      // Keep only diagnostic fields, never a full response, prompt, or credential.
      let providerError: any = null;
      try { providerError = (await res.json())?.error; } catch { /* Non-JSON provider error. */ }
      const safeText = (value: unknown): string | undefined => {
        if (typeof value !== "string") return undefined;
        let text = value;
        for (const secret of [OPENROUTER_API_KEY, SERVICE_ROLE]) {
          if (secret) text = text.replaceAll(secret, "[REDACTED]");
        }
        return text.replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
          .replace(/sk-[A-Za-z0-9_-]+/g, "[REDACTED]").slice(0, 400);
      };
      console.error("[generateAIImage] provider error:", JSON.stringify({
        status: res.status,
        code: typeof providerError?.code === "number" ? providerError.code : safeText(providerError?.code),
        message: safeText(providerError?.message),
        limit_source: safeText(providerError?.metadata?.limit_source),
        reason: safeText(providerError?.metadata?.reason),
        retry_after: safeText(res.headers.get("Retry-After")),
      }));
      return null;
    }
    const data = await res.json();
    logProviderUsage(data, "recipe-image", options.parentGenerationId);
    let b64: string | null = null;
    const content = data?.choices?.[0]?.message?.content;
    if (Array.isArray(content)) {
      for (const part of content) {
        if (part.type === "image_url") { b64 = part.image_url?.url; break; }
        if (part.type === "image") { b64 = part.image?.url ?? part.image?.data; break; }
      }
    }
    const images = data?.choices?.[0]?.message?.images;
    if (!b64 && Array.isArray(images) && images[0]) b64 = images[0]?.image_url?.url ?? images[0]?.url;
    if (!b64) { console.error("[generateAIImage] no image for:", recipeTitle); return null; }
    const base64Data = b64.includes(",") ? b64.split(",")[1] : b64;
    const imageBytes = Buffer.from(base64Data, "base64");
    // Buffer is forgiving; reject malformed payloads instead of saving garbage.
    if (!imageBytes.length || imageBytes.toString("base64").replace(/=+$/, "")
      !== base64Data.replace(/\s/g, "").replace(/=+$/, "")) {
      console.error("[generateAIImage] invalid image encoding:", recipe.id); return null;
    }
    const { error: uploadError } = await supabase.storage.from("recipe-images").upload(`recipes/${recipe.id}.png`, imageBytes, { contentType: "image/png", upsert: true });
    if (uploadError) { console.error("[generateAIImage] upload failed:", recipe.id, uploadError.message); return null; }
    const { data: { publicUrl } } = supabase.storage.from("recipe-images").getPublicUrl(`recipes/${recipe.id}.png`);
    const { error: updateError } = await supabase.from("recipes").update({ image_url: publicUrl }).eq("id", recipe.id);
    if (updateError) { console.error("[generateAIImage] image URL update failed:", recipe.id, updateError.message); return null; }
    console.log("[generateAIImage] done:", recipeTitle);
    return publicUrl;
  } catch (e: any) { console.error("[generateAIImage] error:", e.message); return null; }
}

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

function recipeSourceKey(value: unknown): string | null {
  try {
    if (typeof value !== "string") return null;
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname === "/") return null;
    return url.hostname.replace(/^www\./, "") + url.pathname.replace(/\/+$/, "");
  } catch { return null; }
}

async function findDuplicate(title: string, sourceUrl: unknown): Promise<any | null> {
  const normalized = normalizeTitle(title);
  const words = normalized.split(" ").filter((w) => w.length > 3);
  if (words.length === 0) return null;
  const source = recipeSourceKey(sourceUrl);
  const { data, error } = await supabase.from("recipes").select("*")
    .textSearch("search_vector", words.slice(0, 3).join(" & ")).limit(10);
  if (error) throw new Error("recipe_duplicate_lookup_failed");
  const matches = (data ?? []).filter((row: any) => {
    const existing = normalizeTitle(row.title ?? "");
    const existingSource = recipeSourceKey(row.source_url);
    if (!source || !existingSource) return existing === normalized && !source && !existingSource;
    if (source !== existingSource) return false;
    // A common gallery can hold unrelated dishes. Match a reworded title only
    // when both entries also refer to the same source and have substantial overlap.
    const existingWords = new Set(existing.split(" "));
    return existing === normalized || (words.length >= 3 && words.filter((word) => existingWords.has(word)).length / words.length >= 0.7);
  });
  return matches.sort((a: any, b: any) =>
    Number(Boolean(b.verified_nutrition_snapshot)) - Number(Boolean(a.verified_nutrition_snapshot)) ||
    Number(Boolean(b.image_url)) - Number(Boolean(a.image_url)) ||
    String(a.id).localeCompare(String(b.id)))[0] ?? null;
}

async function saveToLibrary(recipe: any): Promise<{ id: string; existing: any | null } | null> {
  try {
    const duplicate = await findDuplicate(recipe.name ?? recipe.title ?? "", recipe.source_url);
    if (duplicate?.id) {
      supabase.rpc("increment_recipe_search", { recipe_id: duplicate.id }).then(() => {}, () => {});
      return { id: duplicate.id, existing: duplicate };
    }
    const { data, error } = await supabase.from("recipes").insert({
      title: recipe.name ?? recipe.title,
      description: recipe.description ?? null,
      image_url: null,
      source_name: recipe.source_name ?? null,
      source_url: recipe.source_url ?? null,
      prep_time_minutes: recipe.prep_time_minutes ?? null,
      servings: recipe.servings ?? 1,
      calories_per_serving: recipe.calories_per_serving ?? null,
      protein_per_serving: recipe.protein_per_serving ?? null,
      carbs_per_serving: recipe.carbs_per_serving ?? null,
      fat_per_serving: recipe.fat_per_serving ?? null,
      fiber_per_serving: recipe.fiber_per_serving ?? null,
      ingredients: recipe.ingredients ?? [],
      instructions: recipe.instructions ?? [],
      reviews: [], // Do not store model-generated reviews.
      tags: recipe.tags ?? [],
      search_count: 1,
      last_searched_at: new Date().toISOString(),
    }).select("id").single();
    if (error) { console.error("[saveToLibrary] error:", error.message); return null; }
    return { id: data.id, existing: null };
  } catch (e: any) { console.error("[saveToLibrary] error:", e.message); return null; }
}

function mapRow(r: any) {
  return {
    id: r.id, name: r.title, description: r.description, image_url: r.image_url,
    source_name: r.source_name, source_url: r.source_url, prep_time_minutes: r.prep_time_minutes,
    servings: r.servings, calories_per_serving: r.calories_per_serving, protein_per_serving: r.protein_per_serving,
    carbs_per_serving: r.carbs_per_serving, fat_per_serving: r.fat_per_serving, fiber_per_serving: r.fiber_per_serving,
    ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
    instructions: Array.isArray(r.instructions) ? r.instructions.map((s: any) => typeof s === "string" ? s : String(s?.text ?? s?.description ?? JSON.stringify(s))) : [],
    reviews: [], // Stored reviews lack individual verification.
    tags: Array.isArray(r.tags) ? r.tags : [],
    click_count: r.click_count ?? 0,
  };
}

async function searchLibrary(query: string): Promise<any[]> {
  try {
    const words = query.trim().split(/\s+/).filter((w) => w.length > 2);
    if (words.length === 0) return [];
    const { data } = await supabase.from("recipes").select("*")
      .textSearch("search_vector", words.map((w) => w + ":*").join(" & "))
      .order("click_count", { ascending: false }).limit(10);
    return data ?? [];
  } catch { return []; }
}

async function auditImage(recipe: any): Promise<{ match: boolean; confidence: string; what_image_shows: string; reason: string }> {
  const ingredients = (Array.isArray(recipe.ingredients) ? recipe.ingredients : []).slice(0, 8).map((i: any) => i.name ?? i.ingredient ?? String(i)).filter(Boolean).join(", ");
  const steps = (Array.isArray(recipe.instructions) ? recipe.instructions : []).slice(0, 3).map((s: any) => typeof s === "string" ? s : s.text ?? s.description ?? String(s)).filter(Boolean).join(" | ");
  const prompt = `Strict food image auditor. Recipe: "${recipe.title}". Ingredients: ${ingredients}. Steps: ${steps}. Does image show FINAL PREPARED DISH? DRINK→glass, SALAD→mixed bowl, COOKED→cooked version. Reply ONLY JSON: {"match":true/false,"confidence":"high/medium/low","what_image_shows":"desc","reason":"reason"}`;
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "google/gemini-2.5-flash", messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: recipe.image_url } }, { type: "text", text: prompt }] }], max_tokens: 300 }),
    });
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content ?? "{}";
    return JSON.parse(text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim());
  } catch { return { match: false, confidence: "low", what_image_shows: "error", reason: "audit failed" }; }
}

async function runWeeklyAudit(_offset = 0, limit = 63, mode = "weekly") {
  const { data, error } = await supabase.rpc("start_recipe_image_audit_run", { p_limit: limit, p_mode: mode });
  if (error) throw new Error(error.message);
  return { ...data, queued_for_background_processing: true };
}

async function runAuditBatch(runId: string, batchId: string) {
  const { data: recipes, error } = await supabase.rpc("claim_recipe_image_audit_batch", { p_run_id: runId, p_batch_id: batchId });
  if (error) throw new Error(error.message);
  if (!recipes?.length) return { audited: 0, regenerated: 0, claimed: false };
  if (recipes.length > 5) throw new Error("Audit batch exceeds safe size");
  let audited = 0, regenerated = 0, failed = 0;
  await Promise.all(recipes.map(async (recipe: any) => {
    let succeeded = false;
    let result: any = {};
    try {
      let auditResult = { match: false, confidence: "low", what_image_shows: "no image", reason: "no image_url" };
      if (recipe.image_url) auditResult = await auditImage(recipe);
      const needsRegen = !recipe.image_url || !auditResult.match || auditResult.confidence === "low";
      const newImageUrl = needsRegen ? await generateAIImage(recipe, { replaceExisting: true }) : null;
      const { error: auditError } = await supabase.from("recipe_image_audits").upsert({ recipe_id: recipe.id, recipe_title: recipe.title, image_url: recipe.image_url, match: auditResult.match, confidence: auditResult.confidence, what_image_shows: auditResult.what_image_shows, reason: auditResult.reason, regenerated: needsRegen && !!newImageUrl, new_image_url: newImageUrl, audited_at: new Date().toISOString() }, { onConflict: "recipe_id" });
      if (auditError) throw new Error(auditError.message);
      audited++;
      if (newImageUrl) regenerated++;
      succeeded = !needsRegen || !!newImageUrl;
      result = { audited: true, regenerated: !!newImageUrl, error: succeeded ? null : "generation_failed" };
    } catch (error: any) {
      console.error("[weekly-audit-batch] item failed:", recipe.id, error.message);
      result = { error: "audit_item_failed" };
    }
    if (!succeeded) failed++;
    const { error: finishError } = await supabase.rpc("finish_recipe_image_audit_item", { p_run_id: runId, p_batch_id: batchId, p_recipe_id: recipe.id, p_succeeded: succeeded, p_result: result });
    if (finishError) console.error("[weekly-audit-batch] completion record failed:", recipe.id, finishError.message);
  }));
  return { audited, regenerated, failed, claimed: true };
}

async function verifiedRecipeCaller(req: Request): Promise<boolean> {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.get("Authorization") ?? "");
  if (!match) return false;
  const token = match[1];
  if (SERVICE_ROLE && token === SERVICE_ROLE) return true;
  try {
    const { data, error } = await supabase.auth.getUser(token);
    return !error && !!data?.user?.id;
  } catch { return false; }
}

function verifiedRecipeServiceCaller(req: Request): boolean {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.get("Authorization") ?? "");
  return Boolean(SERVICE_ROLE) && !!match && match[1] === SERVICE_ROLE;
}

function recipeUnauthorized() {
  return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const started = performance.now();

  if (req.method === "GET") {
    const url = new URL(req.url);
    const type = url.searchParams.get("type");
    const id = url.searchParams.get("id");
    if (type === "generate-image" && id) {
      const { data: recipe } = await supabase.from("recipes").select("id, title, description, ingredients, instructions, image_url").eq("id", id).single();
      if (!recipe) return new Response(JSON.stringify({ image_url: null }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      if (recipe.image_url) return new Response(JSON.stringify({ image_url: recipe.image_url }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      if (!(await verifiedRecipeCaller(req))) return recipeUnauthorized();
      const imageUrl = await generateAIImage(recipe);
      return new Response(JSON.stringify({ image_url: imageUrl }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    if (type === "weekly-audit") {
      if (!verifiedRecipeServiceCaller(req)) return recipeUnauthorized();
      if (url.searchParams.get("dry_run") === "true") return new Response(JSON.stringify({ ready: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      const offset = parseInt(url.searchParams.get("offset") ?? "0");
      const limit = parseInt(url.searchParams.get("limit") ?? "63");
      const mode = url.searchParams.get("mode") === "validation" ? "validation" : "weekly";
      const result = await runWeeklyAudit(offset, limit, mode);
      return new Response(JSON.stringify(result), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  try {
    if (!OPENROUTER_API_KEY) return new Response(JSON.stringify({ error: "Server configuration error" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    // Parse body first so we can check type before enforcing auth
    const body = await req.json();
    const { query, type } = body;
    let userGoals = body.userGoals;
    console.log("[recipe-finder] POST type:", type, "query:", query);

    if (type === "weekly-audit-batch") {
      if (!verifiedRecipeServiceCaller(req)) return recipeUnauthorized();
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuid.test(body.run_id ?? "") || !uuid.test(body.batch_id ?? "")) {
        return new Response(JSON.stringify({ error: "Invalid audit batch" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(await runAuditBatch(body.run_id, body.batch_id)), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ── Browse: public, no auth required ──────────────────────────────────────
    if (type === "browse") {
      const page = Number(body.page ?? 0);
      const limit = 12;
      const offset = page * limit;
      console.log("[recipe-finder] browse page:", page, "offset:", offset);
      const { data: rows, error } = await supabase
        .from("recipes")
        .select("*")
        .order("click_count", { ascending: false })
        .range(offset, offset + limit - 1);
      if (error) throw new Error(error.message);
      const recipes = (rows ?? []).map(mapRow);
      const hasMore = recipes.length === limit;
      console.log("[recipe-finder] browse — returned:", recipes.length, "has_more:", hasMore);
      return new Response(
        JSON.stringify({ recipes, has_more: hasMore, total: recipes.length, page }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (type === "search" && query?.trim()) {
      const cached = await searchLibrary(query);
      if (cached.length >= 3) {
        cached.forEach((r: any) => supabase.rpc("increment_recipe_search", { recipe_id: r.id }).then(() => {}, () => {}));
        return new Response(JSON.stringify({ recipes: cached.map(mapRow), duration_ms: Math.round(performance.now() - started), from_cache: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }
    if (!(await verifiedRecipeCaller(req))) return recipeUnauthorized();
    let userMessage = "";
    let goalContext: { db: Parameters<typeof readNutritionGoalSnapshot>[0]; owner: string; snapshot: NutritionGoalSnapshot } | null = null;
    if (type === "suggestions") {
      const { data: authData, error: authError } = await supabase.auth.getUser((req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, ""));
      if (authError || !authData.user) return recipeUnauthorized();
      const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
      if (!anonKey) return new Response(JSON.stringify({ error: "configuration_error" }), { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
      const goalDb = createClient(SUPABASE_URL, anonKey, {
        global: { headers: { Authorization: req.headers.get("Authorization")! } },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      const goal = await readNutritionGoalSnapshot(goalDb, authData.user.id);
      requireMatchingGoalSnapshot(goal, body.expected_goal);
      goalContext = { db: goalDb, owner: authData.user.id, snapshot: goal };
      userGoals = { calories: goal.daily_calories, protein: goal.protein_g, carbs: goal.carbs_g, fat: goal.fats_g, fiber: goal.fiber_g };

      userMessage = `Generate 3 personalized recipe suggestions for a user with these daily macro goals: Calories: ${userGoals.calories} kcal, Protein: ${userGoals.protein}g, Carbs: ${userGoals.carbs}g, Fat: ${userGoals.fat}g, Fiber: ${userGoals.fiber}g. Current time: ${new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}. Find real recipes from AllRecipes, Serious Eats, Food Network, or Epicurious.`;
    } else {
      userMessage = `Search the web for 5 real recipes matching: "${query}". Search: allrecipes.com, seriouseats.com, foodnetwork.com, epicurious.com, bonappetit.com, tasty.co, delish.com, skinnytaste.com, halfbakedharvest.com, minimalistbaker.com. Return REAL recipe data with real source URLs. Set image_url to null.`;
    }
    const systemPrompt = `You are a recipe search assistant with real-time web access. Find REAL recipes from cooking websites. CRITICAL RULES: 1. calories_per_serving MUST be > 0. 2. instructions MUST have at least 5 steps. 3. image_url: always return null. 4. source_url: return the REAL URL. 5. DO NOT invent recipes. 6. Do not create, quote, or include reviews or reviewer ratings. Return ONLY valid JSON, no markdown: {"recipes":[{"id":"uuid","name":"Recipe Name","description":"Brief description","image_url":null,"source_name":"AllRecipes","source_url":"https://allrecipes.com/recipe/...","prep_time_minutes":30,"servings":4,"calories_per_serving":450,"protein_per_serving":35,"carbs_per_serving":40,"fat_per_serving":12,"fiber_per_serving":5,"ingredients":[{"name":"chicken breast","amount":"200g","calories":330,"protein":62,"carbs":0,"fat":7}],"instructions":["Step 1: ...","Step 2: ...","Step 3: ...","Step 4: ...","Step 5: ..."],"tags":["high-protein","quick"]}]}`;
    const chatRes = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${OPENROUTER_API_KEY}`, "Content-Type": "application/json", "HTTP-Referer": "https://macro-goal.app", "X-Title": "Macro Goal Recipe Finder" },
      body: JSON.stringify({ model: "google/gemini-2.5-flash:online", messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userMessage }], temperature: 0.2, max_tokens: 6000 }),
    });
    if (!chatRes.ok) {
      const errText = await chatRes.text();
      console.error("[recipe-finder] OpenRouter error:", chatRes.status, errText);
      return new Response(JSON.stringify({ error: "AI search failed" }), { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const chatData = await chatRes.json();
    logProviderUsage(chatData, type === "suggestions" ? "recipe-suggestions" : "recipe-search");
    const rawContent = chatData.choices?.[0]?.message?.content ?? "";
    let recipes: any[] = [];
    try { recipes = JSON.parse(rawContent).recipes ?? []; }
    catch {
      try {
        const blockMatch = rawContent.match(/```json\s*([\s\S]*?)\s*```/);
        if (blockMatch) recipes = JSON.parse(blockMatch[1].trim()).recipes ?? [];
        else { const objMatch = rawContent.match(/\{[\s\S]*"recipes"[\s\S]*\}/); if (objMatch) recipes = JSON.parse(objMatch[0]).recipes ?? []; }
      } catch (e2) { console.error("[recipe-finder] JSON parse failed:", e2); }
    }
    // Bound catalog writes and paid image fan-out to the number explicitly requested.
    recipes = (Array.isArray(recipes) ? recipes : [])
      .filter((r: any) => r && r.calories_per_serving > 0 && Array.isArray(r.instructions) && r.instructions.length >= 3)
      .slice(0, type === "suggestions" ? 3 : 5)
      .map((r: any) => ({ ...r, reviews: [], url_verified: false, usda_verified: false, verified: false }));
    if (goalContext) await recheckNutritionGoalSnapshot(goalContext.db, goalContext.owner, goalContext.snapshot);
    const results: any[] = [], needsImage: any[] = [];
    const seen = new Set<string>();
    // With at most five inputs, resolve in order so another item from this
    // response can find the newly saved row instead of racing its insert.
    for (const item of recipes) {
      const stored = await saveToLibrary(item);
      if (!stored || seen.has(stored.id)) continue;
      seen.add(stored.id);
      if (stored.existing) {
        results.push(mapRow(stored.existing));
      } else {
        const fresh = { ...item, id: stored.id, image_url: null };
        results.push(fresh);
        needsImage.push(fresh);
      }
    }
    recipes = results;
    if (goalContext) await recheckNutritionGoalSnapshot(goalContext.db, goalContext.owner, goalContext.snapshot);
    const response = new Response(JSON.stringify({ recipes, duration_ms: Math.round(performance.now() - started), from_cache: false,
      ...(goalContext ? { goal_snapshot: goalContext.snapshot } : {}) }), { headers: { ...corsHeaders, "Content-Type": "application/json", ...(goalContext ? { "Cache-Control": "no-store" } : {}) } });
    if (needsImage.length) EdgeRuntime.waitUntil(Promise.all(needsImage.map((r: any) => generateAIImage(r, { parentGenerationId: chatData.id }))));
    return response;
  } catch (e: any) {
    if (e instanceof NutritionGoalContextError) return new Response(JSON.stringify({ error: e.code }), { status: e.status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
    console.error("[recipe-finder] error:", e.message);
    return new Response(JSON.stringify({ error: "Internal Server Error", detail: e.message }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
