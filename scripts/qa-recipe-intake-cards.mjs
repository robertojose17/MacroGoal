#!/usr/bin/env node
// Read-only intake QA. A draft passing this check is not a publishable recipe.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const path = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'reviewed-recipe-expansion');
const keys = ['calories_kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sodium_mg'];
const slots = new Set(['breakfast', 'lunch', 'dinner', 'snack']);
const styles = new Set(['air-fryer', 'meal-prep', 'under-30-minutes', 'one-pan-meals', 'slow-cooker', 'instant-pot', 'easy-recipes', 'freezer-friendly']);
const seen = new Set();
const counts = { cards: 0, calculatedPanelsReplayed: 0, missingPanel: 0, sourcePhotoLinks: 0, styleKeys: [], countsAreNotProduction: true };
const tagged = new Set();
const number = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const ratio = (input, basis) => number(input) && number(basis) && basis > 0 ? input / basis : null;
const isUrl = value => typeof value === 'string' && new URL(value).protocol === 'https:';

for (const name of readdirSync(path).sort()) {
  if (!name.endsWith('.json')) continue;
  const card = JSON.parse(readFileSync(join(path, name), 'utf8'));
  const check = (pass, detail) => assert.ok(pass, `${name}: ${detail}`);
  assert.equal(card.schema, 'macrogoal.recipe-intake.v1', name);
  check(!seen.has(card.id) && typeof card.id === 'string' && card.id.length, 'unique ID required');
  seen.add(card.id);
  check(card.readyToPublish === false, 'staged recipes must not be marked as ready to publish');
  check(card.title?.en && card.title?.es && isUrl(card.source?.url), 'bilingual title and publication source required');
  assert.deepEqual(card.nutritionKeys, keys, name);
  check(card.proposedSlots.every(s => slots.has(s)), 'unknown meal slot');
  for (const s of card.proposedStyles) {
    check(styles.has(s), 'unknown cooking style');
    tagged.add(s);
  }
  check(card.ingredients.length > 0, 'ingredient evidence required');
  if (card.image?.url && isUrl(card.image.url)) counts.sourcePhotoLinks++;
  counts.cards++;
  if (card.computedPerServing === null) {
    counts.missingPanel++;
    continue;
  }

  const divisor = card.yield?.macroServingDivisor ?? 1;
  check(number(divisor) && divisor > 0, 'invalid recipe yield divisor');
  check(card.computedPerServing.length === keys.length, 'invalid panel length');
  for (let i = 0; i < keys.length; i++) {
    const filed = card.computedPerServing[i];
    if (filed === null) continue;
    check(number(filed), `invalid panel value for ${keys[i]}`);
    let computed = 0;
    for (const ingredient of card.ingredients) {
      if (ingredient.refType === 'neutral-preparation-water' && ingredient.nutrition === null) continue;
      const amount = ratio(ingredient.grams, ingredient.basisG) ??
        ratio(ingredient.volumeMl ?? ingredient.milliliters, ingredient.basisMl);
      const nutrient = ingredient.nutrition?.[i];
      check(amount !== null && number(nutrient), `calculated value claims incomplete input: ${keys[i]} / ${ingredient.name}`);
      computed += amount * nutrient / divisor;
    }
    check(Math.abs(computed - filed) <= 0.03, `arithmetic mismatch for ${keys[i]}: calculated ${computed}; staged ${filed}`);
  }
  counts.calculatedPanelsReplayed++;
}
counts.styleKeys = [...tagged].sort();
console.log(JSON.stringify(counts, null, 2));
