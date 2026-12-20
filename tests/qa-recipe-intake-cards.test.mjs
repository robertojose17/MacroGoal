import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/qa-recipe-intake-cards.mjs', import.meta.url));
const sample = fileURLToPath(new URL('../docs/reviewed-recipe-expansion/sunflower-apple-pear-pita-v1.json', import.meta.url));
function fixture(mutate) {
  const card = JSON.parse(readFileSync(sample, 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'macrogoal-recipe-'));
  try {
    mutate(card);
    writeFileSync(join(dir, 'card.json'), JSON.stringify(card));
    return spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
test('the staged intake is bilingual and its numeric panels replay', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const counts = JSON.parse(result.stdout);
  assert.ok(counts.cards >= 29);
  assert.ok(counts.calculatedPanelsReplayed >= 22);
  assert.equal(counts.countsAreNotProduction, true);
});
test('known ingredient amounts cannot silently change computed macros', () => {
  const result = fixture(card => { card.ingredients[0].grams *= 2; });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /arithmetic mismatch/);
});
test('a calculation cannot treat an unknown nutrient as zero', () => {
  const result = fixture(card => { card.ingredients[0].nutrition[1] = null; });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /calculated value claims incomplete input/);
});
test('a draft cannot be marked approved by changing its flag', () => {
  const result = fixture(card => { card.readyToPublish = true; });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /staged recipes must not be marked as ready to publish/);
});
