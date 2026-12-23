import { captureUsdaPortions, portionGrams, nutritionForGrams } from "./foodPortions.mjs";

const unitGroups = {
  g: ["g", "gr", "gram", "grams", "gramo", "gramos"],
  kg: ["kg", "kilogram", "kilograms", "kilogramo", "kilogramos"],
  oz: ["oz", "ounce", "ounces", "onza", "onzas"],
  lb: ["lb", "lbs", "pound", "pounds", "libra", "libras"],
  cup: ["cup", "cups", "taza", "tazas"],
  tbsp: ["tbsp", "tablespoon", "tablespoons", "cucharada", "cucharadas"],
  tsp: ["tsp", "teaspoon", "teaspoons", "cucharadita", "cucharaditas"],
  ml: ["ml", "milliliter", "milliliters", "mililitro", "mililitros"],
  slice: ["slice", "slices", "rebanada", "rebanadas"],
  clove: ["clove", "cloves", "diente", "dientes"],
  piece: ["piece", "pieces", "pieza", "piezas"],
};
const units = new Map(Object.entries(unitGroups).flatMap(([key, names]) => names.map((word) => [word, key])));
const massFactors = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 };
const positive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 100000;
const fractions = {
  "¼": "1/4", "½": "1/2", "¾": "3/4", "⅐": "1/7", "⅑": "1/9", "⅒": "1/10",
  "⅓": "1/3", "⅔": "2/3", "⅕": "1/5", "⅖": "2/5", "⅗": "3/5", "⅘": "4/5",
  "⅙": "1/6", "⅚": "5/6", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8",
};

function canonicalUnit(value) {
  return units.get(value?.toLowerCase().replace(/\.$/, "")) ?? null;
}

/** Parse a single explicit quantity and unit. Never choose a point in a range. */
export function parseRecipeMeasure(raw) {
  if (typeof raw !== "string" || raw.length > 100) return null;
  const text = raw.trim().replace(/[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/gu, (f, i, value) =>
    (i > 0 && /\d/.test(value[i - 1]) ? " " : "") + fractions[f]).replace(/⁄/g, "/");
  const fractional = /^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)\s*([a-z]+\.?)$/i.exec(text);
  if (fractional) {
    const [, whole, n, d, label] = fractional;
    const quantity = Number(whole ?? 0) + Number(n) / Number(d);
    const unit = canonicalUnit(label);
    return unit && positive(quantity) ? { quantity, unit } : null;
  }
  const decimal = /^(\d+(?:[.,]\d+)?|[.,]\d+)\s*([a-z]+\.?)$/i.exec(text);
  if (!decimal || /^\d{1,3},\d{3}$/.test(decimal[1])) return null;
  const quantity = Number(decimal[1].replace(",", "."));
  const unit = canonicalUnit(decimal[2]);
  return unit && positive(quantity) ? { quantity, unit } : null;
}

const identity = (value) => typeof value === "string"
  ? value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ")
  : "";
const genericTypes = new Set(["Foundation", "SR Legacy", "Survey (FNDDS)"]);

/** A search ranking or a generic substitute is not identity evidence. */
export function exactRecipeUsdaId(ingredientName, foods) {
  const name = identity(ingredientName);
  if (!name || !Array.isArray(foods)) return null;
  const matching = new Set(foods.filter((food) => genericTypes.has(food?.dataType)
    && identity(food.description) === name && Number.isSafeInteger(food.fdcId) && food.fdcId > 0)
    .map((food) => food.fdcId));
  return matching.size === 1 ? matching.values().next().value : null;
}

function verifiedMass(measure, food, fdcId, now) {
  if (Object.hasOwn(massFactors, measure.unit)) {
    // A unit conversion proves the stated mass only, not the recipe source's accuracy.
    const grams = measure.quantity * massFactors[measure.unit];
    return positive(grams) ? { grams, mass_basis: "explicit_mass" } : null;
  }
  const portions = captureUsdaPortions(food, fdcId, now)?.portions ?? [];
  const matches = portions.filter((p) => {
    const bare = canonicalUnit(p.description);
    if (bare) return bare === measure.unit;
    const parsed = parseRecipeMeasure(p.description);
    // Reject qualified and conflicting portion labels; never assume density.
    return parsed?.unit === measure.unit && parsed.quantity === p.amount;
  });
  const candidates = matches.map((p) => ({ grams: portionGrams(p, measure.quantity), portion: p }))
    .filter((candidate) => candidate.grams !== null);
  const first = candidates[0];
  if (!first || !candidates.every(({ grams }) => Math.abs(grams - first.grams) < 1e-8)) return null;
  return { grams: first.grams, mass_basis: "fdc_portion", fdc_portion_id: first.portion.sourcePortionId };
}

function readFdcNutrition(food) {
  const rows = Array.isArray(food?.foodNutrients) ? food.foodNutrients : [];
  const value = (id, unit) => {
    const matches = rows.filter((r) => r?.nutrient?.id === id && r?.nutrient?.unitName?.toLowerCase() === unit);
    if (!matches.length || !matches.every((r) => typeof r.amount === "number" && Number.isFinite(r.amount)
      && r.amount >= 0 && r.amount <= (unit === "g" ? 100 : 1000) && r.amount === matches[0].amount)) return null;
    return matches[0].amount;
  };
  const calories = value(1008, "kcal") ?? value(2048, "kcal") ?? value(2047, "kcal");
  const protein = value(1003, "g");
  const carbs = value(1005, "g");
  const fat = value(1004, "g");
  const fiber = value(1079, "g");
  if ([calories, protein, carbs, fat].some((n) => n === null)) return null;
  return { calories, protein, carbs, fat, fiber };
}

/** Verify exact identity + a measured amount + real USDA detail before scaling. */
export function verifyRecipeUsdaIngredient(ingredient, food, fdcId, now = new Date().toISOString()) {
  if (!ingredient || !Number.isSafeInteger(fdcId) || fdcId <= 0 || food?.fdcId !== fdcId
    || !genericTypes.has(food.dataType) || !identity(ingredient.name) || identity(ingredient.name) !== identity(food.description)) return null;
  const measure = parseRecipeMeasure(ingredient.amount);
  if (!measure) return null;
  const mass = verifiedMass(measure, food, fdcId, now);
  if (!mass) return null;
  const per100 = readFdcNutrition(food);
  const nutrition = per100 && nutritionForGrams(per100, mass.grams);
  if (!nutrition) return null;
  return {
    name: ingredient.name,
    amount: ingredient.amount,
    ...mass,
    ...nutrition,
    usda_verified: true,
    verification_source: "usda",
    usda_fdc_id: fdcId,
  };
}
