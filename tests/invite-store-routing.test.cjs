const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const read = (p) => readFileSync(join(__dirname, '..', p), 'utf8');
const ios = 'https://apps.apple.com/us/app/macro-goal/id6755788871';
const android = 'https://play.google.com/store/apps/details?id=com.robertojose.macrogoal';
const storeScript = read('public/invite/open-store.js');
function redirect(navigator, search = '') {
  const hits = [];
  runInNewContext(storeScript, {
    navigator, URLSearchParams,
    location: { search, replace: (url) => hits.push(url) },
    document: { getElementById: (id) => ({ href: id === 'ios-app' ? ios : android }) },
  });
  return hits;
}

test('recipient iPhone or iPad opens App Store, including desktop-mode iPad', () => {
  assert.deepEqual(redirect({ userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit WhatsApp' }), [ios]);
  assert.deepEqual(redirect({ userAgent: 'Mozilla/5.0 (iPad) AppleWebKit' }), [ios]);
  assert.deepEqual(redirect({ userAgent: 'Mozilla/5.0 Macintosh', platform: 'MacIntel', maxTouchPoints: 5 }), [ios]);
});

test('recipient Android opens Google Play, including messages in-app browser', () => {
  assert.deepEqual(redirect({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel) WhatsApp' }), [android]);
});

test('desktop, unknown devices, crawlers and explicit chooser stay on the landing', () => {
  assert.deepEqual(redirect({ userAgent: 'Mozilla/5.0 Macintosh', platform: 'MacIntel', maxTouchPoints: 0 }), []);
  assert.deepEqual(redirect({ userAgent: 'Mozilla/5.0 Windows NT' }), []);
  assert.deepEqual(redirect({ userAgent: 'facebookexternalhit/1.1 (iPhone)' }), []);
  assert.deepEqual(redirect({ userAgent: 'Applebot (iPhone)' }), []);
  assert.deepEqual(redirect({ userAgent: 'Mozilla/5.0 (iPhone)' }, '?choose=1'), []);
});

test('both languages serve the real brand metadata and both direct links without JS', () => {
  for (const [lang, title] of [['en', 'Join me on Macro Goal'], ['es', 'Únete a mí en Macro Goal']]) {
    const html = read(`public/invite/${lang}.html`);
    assert.ok(html.includes(`<html lang="${lang}">`));
    assert.ok(html.includes(`<meta property="og:title" content="${title}">`));
    assert.ok(html.includes('https://macro-goal--invite.expo.app/invite/macro-goal-icon.png'));
    assert.ok(html.includes(`id="ios-app" href="${ios}"`));
    assert.ok(html.includes(`id="android-app" href="${android}"`));
  }
  const logo = readFileSync(join(__dirname, '..', 'public/invite/macro-goal-icon.png'));
  assert.deepEqual(logo, readFileSync(join(__dirname, '..', 'assets/icon.png')));
});
