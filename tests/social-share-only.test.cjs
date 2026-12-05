const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const source = (p) => readFileSync(join(__dirname, '..', p), 'utf8');
const social = source('app/(tabs)/check-ins.tsx');
const home = source('app/(tabs)/(home)/index.tsx');

test('Home does not prompt or write an affiliate flag when it opens', () => {
  assert.doesNotMatch(home, /referral_prompt_shown|referralChecked|\/referrals/);
  assert.match(home, /loadData\(\);\s+loadPlans\(\);/);
});

test('Settings does not advertise or open the affiliate program on any platform', () => {
  for (const suffix of ['', '.ios', '.android']) {
    assert.doesNotMatch(source(`app/settings${suffix}.tsx`), /profile\.earnMoney|\/affiliate-(?:welcome|admin)/);
  }
});

test('retired bookmarks redirect to Social and do not load the old program', () => {
  for (const name of ['referrals', 'affiliate-welcome', 'affiliate-apply', 'affiliate-admin']) {
    const alias = source(`app/${name}.tsx`);
    assert.match(alias, /<Redirect href="\/\(tabs\)\/check-ins" \/>/);
    assert.doesNotMatch(alias, /affiliateApi|supabase|useEffect|openURL/);
  }
});

test('both ordinary invite buttons use sharing, not referrals', () => {
  assert.equal([...social.matchAll(/onPress=\{handleShareFriendInvite\}/g)].length, 2);
  assert.doesNotMatch(social, /\/referrals|affiliate_code/);
  assert.match(social, /https:\/\/macro-goal--invite\.expo\.app\/invite/);
  assert.match(social, /Share\.share\(\{ url: friendInviteUrl \}, \{ subject: friendInviteHeading \}\)/);
  assert.match(social, /Share\.share\(\{ title: friendInviteHeading, message: friendInviteMessage \}\)/);
  assert.doesNotMatch(social, /apps\.apple\.com|play\.google\.com/);
  assert.match(social, /<Text selectable[^>]*>\{friendInviteMessage\}<\/Text>/);
});
