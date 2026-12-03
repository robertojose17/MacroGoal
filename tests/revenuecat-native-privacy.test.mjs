import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const native = readFileSync(new URL('../utils/purchases.native.ts', import.meta.url), 'utf8');
const layout = readFileSync(new URL('../app/_layout.tsx', import.meta.url), 'utf8');
const web = readFileSync(new URL('../utils/purchases.ts', import.meta.url), 'utf8');
const script = stripTypeScriptTypes(native.replace(/^import .*;\r?\n/gm, '')
  .replace(/^export (?:default Purchases;|{ LOG_LEVEL };)\r?\n/gm, '')
  .replace(/^export /gm, '')) +
  '\n({ loginRevenueCat, withRevenueCatUser, getRevenueCatOffering, logoutRevenueCat })';

function fixture(os) {
  let session;
  let sdkOwner;
  let onAuth;
  const calls = [];
  const auth = {
    getSession: async () => ({ data: { session }, error: null }),
    onAuthStateChange: cb => { onAuth = cb; },
  };
  const premium = { entitlements: { active: { premium: {} } } };
  const Purchases = {
    configure(config) { calls.push(['configure', config.appUserID]); sdkOwner = config.appUserID; },
    getAppUserID: async () => sdkOwner,
    logIn: async id => { calls.push(['login', id]); sdkOwner = id; },
    setEmail: () => assert.fail('Native login must not sync email'),
    enableAdServicesAttributionTokenCollection: async () => { calls.push(['apple-attribution']); },
    getOfferings: async () => ({ all: { main: { identifier: 'main', availablePackages: [{}] } } }),
    restorePurchases: async () => sdkOwner === 'premium-control' ? premium : { entitlements: { active: {} } },
  };
  const api = runInNewContext(script, {
    Purchases, Platform: { OS: os, select: config => config[os] },
    Constants: { expoConfig: { extra: { revenueCat: { iosApiKey: 'ios', androidApiKey: 'android' } } } },
    supabase: { auth }, setTimeout, clearTimeout,
  });
  return {
    api, calls, signIn: id => {
      session = { user: { id, email: 'synthetic-sign-in@example.invalid' } };
      onAuth('SIGNED_IN', session);
    },
  };
}

for (const os of ['ios', 'android']) {
  test(os + ': UUID login, offering and Premium restore do not require email', async () => {
    const { api, calls, signIn } = fixture(os);
    signIn('free-test');
    await api.loginRevenueCat('free-test', os);
    assert.equal((await api.getRevenueCatOffering('free-test', 'main')).offering.identifier, 'main');
    signIn('premium-control');
    await api.loginRevenueCat('premium-control', os);
    await assert.rejects(api.loginRevenueCat('free-test', os), /RC_AUTH_REQUIRED/);
    const restored = await api.withRevenueCatUser('premium-control', sdk => sdk.restorePurchases());
    assert.ok(restored.entitlements.active.premium);
    assert.deepEqual(calls, os === 'ios'
      ? [['configure', 'free-test'], ['apple-attribution'], ['login', 'premium-control'], ['apple-attribution']]
      : [['configure', 'free-test'], ['login', 'premium-control']]);
  });
}

test('sign-in still applies the affiliate code and syncs Premium for the active owner', () => {
  assert.match(layout, /loginRevenueCat\(user\.id, apiKey\)\.then[\s\S]{0,470}setRevenueCatAffiliateCode\(code\)[\s\S]{0,160}syncPremiumMembership\(\)/);
  assert.doesNotMatch(native, /\.setEmail\(/);
  assert.match(web, /loginRevenueCat\(_userId: string, _apiKey: string\)/);
});
