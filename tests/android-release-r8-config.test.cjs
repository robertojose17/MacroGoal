const test = require('node:test');
const assert = require('node:assert/strict');
const { expo } = require('../app.json');

test('Android production release explicitly enables R8 without changing platform behavior', () => {
  const plugins = expo.plugins.filter(p => Array.isArray(p) && p[0] === 'expo-build-properties');
  assert.equal(plugins.length, 1);
  const [_, config] = plugins[0];
  assert.equal(config.android.enableMinifyInReleaseBuilds, true);
  assert.equal(config.android.minSdkVersion, 26);
  assert.equal(config.android.newArchEnabled, true);
  assert.notEqual(config.android.enableShrinkResourcesInReleaseBuilds, true);
  assert.deepEqual(config.ios, { buildReactNativeFromSource: true });
  assert.equal(expo.android.package, 'com.robertojose.macrogoal');
});
