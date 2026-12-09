const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { parseRecipeAmount, scaleRecipeAmount, parsePlanPortion } = require('../utils/recipeQuantity.ts');
const { makePlanRecipePreview, savedRecipeSourceUrl, selectPlanRecipeLines, holdDraftPlanRecipe, readDraftPlanRecipe } = require('../utils/planRecipePreview.ts');

test('mixed, Unicode and plain fractions scale without changing the unit dimension', () => {
  for (const [source, expected] of [['1 1/2 cups','3 cups'], ['1½ cups','3 cups'], ['½ cup','1 cup'], ['1/2 cup','1 cup'], ['240 mL','480 mL'], ['2 slices','4 slices']]) {
    assert.equal(scaleRecipeAmount(source, 2), expected);
  }
  assert.equal(scaleRecipeAmount('1,5 tazas', 2, 'es'), '3 tazas');
  assert.equal(scaleRecipeAmount('1 cup', 1 / 8), '1/8 cup');
});
test('range, arbitrary text and unsupported decimal punctuation are not guessed', () => {
  for (const source of ['to taste','1–2 cups','1 to 2 cups','1/0 g','2 x 250 g','1,000 g','1.2.3 g']) {
    assert.equal(scaleRecipeAmount(source, 2), null, source);
  }
  assert.equal(parseRecipeAmount('240 mL').unit, 'mL');
});
const url = 'https://example.com/published-recipe';
const milk = { name: 'Milk', quantity: 240, grams: 247, unit: 'mL', recipeUrl: url, calories: 80, protein: 4, carbs: 9, fats: 1, fiber: 0 };
const bread = { name: 'Bread', quantity: 2, grams: 56, unit: 'slice', recipeUrl: url, calories: 140, protein: 9, carbs: 20, fats: 2, fiber: 3 };
const recipe = { id: 'recipe', title: 'Bread with Milk', source_url: url, servings: 2, verified: true, usda_verified: false, ingredients: [
  { name: 'Milk', amount: '480 mL' }, { name: 'Bread', amount: '4 slices' },
], instructions: [{ step: 1, text: 'Prepare the original batch.' }], image_url: null, prep_time_minutes: 10 };

test('uses original library instructions only when measured ingredients agree and keeps plan nutrition', () => {
  const card = makePlanRecipePreview('My dish', [milk,bread], [recipe]);
  assert.deepEqual(card.recipe.ingredients.map(row => row.amount), ['240 mL','2 slices']);
  assert.deepEqual(card.recipe.instructions, ['Prepare the original batch.']);
  assert.equal(card.recipe.id, recipe.id);
  assert.equal(card.plannedServings, 1);
  assert.equal(card.sourceServings, 2);
  assert.deepEqual(card.totals, { calories: 220, protein: 13, carbs: 29, fats: 3, fiber: 3 });
});

test('unlinked, ambiguous, modified or dimension-incompatible plans never invent a recipe', () => {
  for (const [lines, candidates] of [
    [[{ ...milk, recipeUrl: null },bread], [recipe]],
    [[milk,bread], [recipe,{ ...recipe, id: 'other' }]],
    [[{ ...milk, quantity: 200 },bread], [recipe]],
    [[{ ...milk, unit: 'g' },bread], [recipe]],
    [[{ ...milk, preparation: 'heated' },bread], [recipe]],
    [[milk,{ ...bread, brand: 'Another company' }], [recipe]],
    [[milk,bread], [{ ...recipe, servings: null }]],
    [[milk,bread], [{ ...recipe, verified: false }]],
    [[milk,bread], [{ ...recipe, source_url: 'https://example.com/different' }]],
  ]) {
    const card = makePlanRecipePreview('My dish', lines, candidates);
    assert.deepEqual(card.recipe.instructions, []);
    assert.equal(card.plannedServings, null);
    assert.equal(card.recipe.source_url, null);
  }
  assert.equal(savedRecipeSourceUrl([{ ...milk, recipeUrl: 'javascript:alert(1)' }]), null);
});

test('unknown measures and nutrients remain unknown, not grams or zeroes', () => {
  const card = makePlanRecipePreview('My dish', [{ ...milk, quantity: 0, unit: null, grams: null, fiber: null, calories: null },bread], []);
  assert.equal(card.recipe.ingredients[0].amount, '');
  assert.equal(card.lineCalories[0], null);
  assert.equal(card.totals.fiber, null);
  assert.equal(card.totals.calories, null);
});

test('a date and meal anchor does not pull in another dish or date', () => {
  const items = [
    { id: 'a', date: '2026-12-09', meal_type: 'lunch', dish_description: 'A' },
    { id: 'b', date: '2026-12-09', meal_type: 'lunch', dish_description: 'A' },
    { id: 'c', date: '2026-12-10', meal_type: 'lunch', dish_description: 'A' },
    { id: 'd', date: '2026-12-09', meal_type: 'dinner', dish_description: 'A' },
    { id: 'e', date: '2026-12-09', meal_type: 'lunch', dish_description: 'B' },
  ];
  assert.deepEqual(selectPlanRecipeLines(items, 'b').map(x => x.id), ['a','b']);
  assert.deepEqual(selectPlanRecipeLines(items, 'absent'), []);
});

test('draft navigation token keeps private plan contents out of route and owner-scoped', () => {
  const line = { ...milk };
  const key = holdDraftPlanRecipe({ owner: 'owner-one', name: 'My dish', lines: [line] });
  line.name = 'changed after opening';
  assert.equal(readDraftPlanRecipe(key, 'owner-two'), null);
  assert.equal(readDraftPlanRecipe(key, 'owner-one').lines[0].name, 'Milk');
});

test('both Plans entry points use the shared read-only card, not generated recipes or direct food logging', () => {
  for (const file of ['app/meal-plan-detail.tsx','app/ai-meal-planner.tsx']) {
    const source = readFileSync(file, 'utf8');
    assert.match(source, /pathname: '\/recipe-finder-detail', params: \{ recipe(?:PlanId|DraftKey)/);
    assert.doesNotMatch(source, /functions\/v1\/recipe-details/);
  }
  const shared = readFileSync('app/recipe-finder-detail.tsx', 'utf8');
  assert.match(shared, /return <RecipeFinderDetailContent planPreview=\{preview\} \/>/);
  assert.match(shared, /if \(planAdd \|\| isPlanPreview \|\| !recipe \|\| addClaim\.current\) return/);
  assert.match(shared, /!isPlanPreview && <Modal/);
  assert.match(shared, /supabase\.from\('recipes'\).+\.limit\(2\)/s);
});

test('Plans preview and save use complete decimal input without guessing grouping', () => {
  const screen = readFileSync('app/meal-plan-detail.tsx','utf8');
  const start = screen.indexOf('function computeLiveMacros(');
  const end = screen.indexOf('\n}', start) + 2;
  const preview = new Function('parsePlanPortion',screen.slice(start,end)
    .replace('es: ItemEditState, servingsStr: string','es, servingsStr') + ';return computeLiveMacros;')(parsePlanPortion);
  const item = {selectedOptionKey:'default',gramsPerUnit:100,baseCaloriesPerServing:130,
    baseProteinPerServing:3,baseCarbsPerServing:28,baseFatsPerServing:.5};
  for (const raw of ['1.5','1,5']) {
    assert.equal(parsePlanPortion(raw),1.5);
    assert.equal(preview(item,raw).calories,195);
    assert.equal(preview(item,raw).grams,150);
  }
  assert.equal(parsePlanPortion('0,5'),.5);
  assert.equal(preview(item,'0,5').calories,65);
  assert.equal(parsePlanPortion('0,125'),.125);
  for (const raw of ['1.5.2','1,000','1 000','1.5 g','3e2','-1','0','']) {
    assert.equal(parsePlanPortion(raw),null,raw);
  }
  assert.match(screen,/const servings = parsePlanPortion\(state.servings\);[\s\S]*?if \(servings === null/);
});
