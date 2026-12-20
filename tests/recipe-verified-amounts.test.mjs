import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const ts = createRequire(import.meta.url)("typescript");
const stripTypeScriptTypes = source => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
import { test } from "node:test";
import assert from "node:assert/strict";
import * as ver from "../supabase/functions/_shared/recipeVerification.mjs";

const food = {
  fdcId: 7, description: "Cottage cheese", dataType: "SR Legacy",
  foodPortions: [{ id: 6, amount: 1, gramWeight: 220, measureUnit: { name: "undetermined" }, modifier: "1 cup" }],
  foodNutrients: [[1008, 100, "kcal"], [1003, 25, "g"], [1005, 0, "g"], [1004, 0, "g"]]
    .map(([id, amount, unitName]) => ({ nutrient: { id, unitName }, amount })),
};
function ingredient(amount, name = food.description) {
  return { name, amount, grams: 400, calories: 200, usda_verified: true };
}
const checked = (amount, overridden = food) => ver.verifyRecipeUsdaIngredient(ingredient(amount), overridden, 7, "2026-12-11T00:00:00Z");

test("same ingredient measure in four forms gives actual matching FDC grams and nutrients", () => {
  for (const amount of ["½ cup", "1/2 cup", "0.5 cup", "0,5 taza"]) {
    const result = checked(amount);
    assert.equal(result.amount, amount);
    assert.equal(result.grams, 110);
    assert.equal(result.calories, 110);
    assert.equal(result.protein, 27.5);
    assert.equal(result.carbs, 0);
    assert.equal(result.fiber, null);
    assert.equal(result.fdc_portion_id, "6");
  }
  assert.equal(checked("1½ cups").grams, 330);
});
test("recorded mass works without a USDA unit weight, volume and count do not", () => {
  const overridden = { ...food, foodPortions: [] };
  assert.equal(checked("110 g", overridden).grams, 110);
  for (const amount of [null, "", "2 slices", "½ cup", "120 ml", "2 fl oz", "1–2 oz", "1/0 cup", "to taste", "1,000 g"]) {
    assert.equal(checked(amount, overridden), null, String(amount));
  }
});
test("identity, conflicting weights, and missing nutrients fail closed", () => {
  assert.equal(ver.exactRecipeUsdaId(food.description, [{ ...food, description: "Milk" }, food]), 7);
  assert.equal(ver.exactRecipeUsdaId(food.description, [food, { ...food, fdcId: 8 }]), null);
  assert.equal(ver.exactRecipeUsdaId(food.description, [{ ...food, dataType: "Branded" }]), null);
  assert.equal(checked("110 g", { ...food, fdcId: 8 }), null);
  assert.equal(checked("110 g", { ...food, description: "Ricotta cheese" }), null);
  assert.equal(checked("110 g", { ...food, foodNutrients: food.foodNutrients.slice(0, 3) }), null);
  assert.equal(checked("½ cup", { ...food, foodPortions: [...food.foodPortions, { ...food.foodPortions[0], gramWeight: 180 }] }), null);
  assert.equal(checked("½ cup", { ...food, foodPortions: [{ ...food.foodPortions[0], modifier: "1 cup, chopped" }] }), null);
});

function edgeHarness(name, { recipes = [], cache = [], usda = food } = {}) {
  const source = readFileSync(new URL("../supabase/functions/" + name + "/index.ts", import.meta.url), "utf8")
    .replace(/^import .*;\s*$/mg, "");
  const requests = [], inserts = [], options = [];
  let handler;
  const chain = {
    select() { return this; }, textSearch() { return this; }, order() { return this; },
    limit: async () => ({ data: cache }), range: async () => ({ data: cache }),
    insert(row) {
      inserts.push(row);
      return { select() { return this; }, single: async () => ({ data: { id: "inserted" } }) };
    },
  };
  const db = { from: () => chain, rpc: async () => ({}), auth: { getUser: async () => ({ data: { user: { id: "owner" } } }) } };
  const denyNetwork = async (url, opts) => {
    requests.push(String(url));
    options.push(opts);
    if (new URL(url).hostname === "openrouter.ai") return Response.json({ choices: [{ message: { content: JSON.stringify({recipes}) } }] });
    if (new URL(url).pathname === "/fdc/v1/foods/search") return Response.json({ foods: [usda] });
    if (new URL(url).pathname === "/fdc/v1/food/7") return Response.json(usda);
    throw Error("unexpected endpoint");
  };
  new Function("Deno", "createClient", "fetch", "EdgeRuntime", ...Object.keys(ver), stripTypeScriptTypes(source))(
    {
      env: { get: key => ({
        SUPABASE_URL: "https://fixture.test", SUPABASE_SERVICE_ROLE_KEY: "service-fixture",
        OPENROUTER_API_KEY: "router-fixture", USDA_SEARCH_API_KEY: "usda-fixture",
      })[key] },
      serve: callback => { handler = callback; },
    }, () => db, denyNetwork, { waitUntil: () => {} }, ...Object.values(ver),
  );
  const call = body => handler(new Request("https://fixture.test/", {
    method: "POST", headers: { Authorization: "Bearer service-fixture" }, body: JSON.stringify(body),
  })).then(response => response.json());
  return { call, requests, inserts, options };
}

const review = { author: "Not verified", rating: 5, text: "Generated review" };
const recipe = {
  id: "original", name: "Curd", servings: 1, calories_per_serving: 200,
  instructions: ["A", "B", "C"], reviews: [review], url_verified: true, verified: true, usda_verified: true,
  source_url: "https://example.test/recipe", source_name: "Internal origin record",
};
test("finder fresh search does not display or persist model reviews/verification", async () => {
  const f = edgeHarness("recipe-finder", { recipes: [recipe] });
  const result = await f.call({ type: "search", query: "Curd" });
  assert.deepEqual(result.recipes[0].reviews, []);
  assert.equal(result.recipes[0].verified, false);
  assert.equal(result.recipes[0].url_verified, false);
  assert.equal(result.recipes[0].usda_verified, false);
  assert.deepEqual(f.inserts[0].reviews, []);
  assert.equal(f.inserts[0].source_url, recipe.source_url);
  assert.doesNotMatch(f.options[0].body, /Amazing!|John D\./);
});
test("finder browse and cached search do not expose or delete unverified old review records", async () => {
  const rows = Array.from({ length: 3 }, (_, id) => ({ id, title: "Curd", reviews: [review] }));
  const f = edgeHarness("recipe-finder", { cache: rows });
  for (const body of [{type: "browse"}, {type: "search", query: "Curd"}]) {
    const result = await f.call(body);
    assert.equal(result.recipes.length, 3);
    assert.deepEqual(result.recipes.map(r => r.reviews), [[], [], []]);
  }
  assert.equal(f.requests.length, 0);
  assert.equal(f.inserts.length, 0);
  assert.deepEqual(rows[0].reviews, [review]);
});
test("trending handler inserts equivalent portions with verified nutrition only, without rewriting existing rows", async () => {
  const recipes = ["½ cup", "1/2 cup", "0.5 cup", "2 slices"].map(amount => ({ ...recipe, ingredients: [ingredient(amount)] }));
  const f = edgeHarness("recipe-trending-cron", { recipes });
  const result = await f.call({});
  assert.equal(result.processed, 4);
  assert.equal(result.verified, 3);
  assert.equal(result.saved, 3);
  for (const row of f.inserts) {
    assert.equal(row.calories_per_serving, 110);
    assert.equal(row.protein_per_serving, 27.5);
    assert.equal(row.ingredients[0].grams, 110);
    assert.equal(row.fiber_per_serving, null);
    assert.equal(row.url_verified, false);
    assert.deepEqual(row.reviews, []);
  }
  assert.equal(f.requests.filter(url => url.endsWith("/foods/search")).length, 4);
  assert.ok(f.requests.every(url => /^(https:\/\/openrouter.ai\/|https:\/\/api.nal.usda.gov\/)/.test(url)));
});

test("finder reuses the existing recipe revision and photo, not newly generated nutrition", async () => {
  const stored = {id:"stored", title:"Creamy Cottage Cheese Eggs", calories_per_serving:224, servings:2,
    source_url:"https://www.example.test/recipe/241160/", image_url:"https://cdn.example.test/existing.png",
    ingredients:[{name:"egg",amount:"4"}], instructions:["source checked"]};
  const guessed = {...recipe,name:stored.title,source_url:"https://example.test/recipe/241160?utm_source=test",
    calories_per_serving:900,servings:30};
  const f = edgeHarness("recipe-finder", {recipes:[guessed,guessed],cache:[stored]});
  const out = await f.call({type:"search",query:"Creamy Cottage Cheese Eggs"});
  assert.equal(out.recipes.length,1);
  const result=out.recipes[0];
  assert.equal(result.id,stored.id);
  assert.equal(result.calories_per_serving,224);
  assert.equal(result.servings,2);
  assert.equal(result.image_url,stored.image_url);
  assert.deepEqual(result.ingredients,stored.ingredients);
  assert.equal(f.inserts.length,0);
  assert.equal(f.requests.length,1);
});

test("same title from a different canonical source does not inherit a saved picture or nutrition", async () => {
  const stored = {id:"old", title:"Creamy Cottage Cheese Eggs", source_url:"https://example.test/edition-A",
    image_url:"https://cdn.example.test/edition-a.png",calories_per_serving:300};
  const variant={...recipe,name:stored.title,source_url:"https://example.test/edition-B"};
  const f = edgeHarness("recipe-finder", {recipes:[variant],cache:[stored]});
  const out = await f.call({type:"search",query:"Creamy Cottage Cheese Eggs"});
  assert.equal(out.recipes[0].id,"inserted");
  assert.equal(out.recipes[0].image_url,null);
  assert.equal(out.recipes[0].calories_per_serving,variant.calories_per_serving);
  assert.equal(out.recipes[0].verified,false);
  assert.equal(f.inserts.length,1);
});
