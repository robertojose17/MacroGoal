import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const shell = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
test('the web shell registers the exported root worker from onboarding and other nested URLs', () => {
  const match = shell.match(/navigator\.serviceWorker\.register\('([^']+)', \{ scope: '([^']+)' \}\)/);
  assert.ok(match);
  for (const route of ['/', '/onboarding/complete', '/auth/signup', '/settings', '/planning']) {
    const origin = 'https://macrogoal.example';
    assert.equal(new URL(match[1], origin + route).href, origin + '/sw.js');
    assert.equal(new URL(match[2], origin + route).href, origin + '/');
  }
});
