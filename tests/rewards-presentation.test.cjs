const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const {rewardOfferCopy,rewardDashboardTitle}=require('../features/rewards/presentation.ts');
for(const es of [false,true]){
  test('Android offer discloses verification, regular price, renewal, paid first month and benefits '+es,()=>{
    const c=rewardOfferCopy(es,'android');
    assert.match(c.title,/GRATIS|FREE/);
    assert.match(c.qualifier,/25/);assert.match(c.qualifier,/85\+/);assert.match(c.qualifier,/Google Play/);
    assert.match(c.qualifier,/precio mensual mostrado|displayed monthly price/);
    assert.match(c.qualifier,/renovación sigue activa|auto-renew is on/);
    assert.match(c.details,/primer mes se paga|first month is paid/);
    assert.match(c.details,/fecha pasada|backdated/);assert.match(c.details,/mismos beneficios|benefits stay the same/);
    assert.match(c.management,/Google Play/);
  });
  for(const state of ['earned','processing','review','awaiting_apple']) test('Unconfirmed title '+state+' '+es,()=>{
    assert.match(rewardDashboardTitle(es,state,false),/confirmación pendiente|confirmation pending/);
    assert.doesNotMatch(rewardDashboardTitle(es,state,false),/mes gratis confirmado|free month confirmed/i);
    assert.match(rewardDashboardTitle(es,state,true),/renovación pendiente|renewal pending/);
  });
  test('Confirmed state alone confirms free month '+es,()=>{
    assert.match(rewardDashboardTitle(es,'confirmed',false),/mes gratis confirmado|free month confirmed/i);
    assert.doesNotMatch(rewardDashboardTitle(es,'tracking',false),/confirmado|confirmed/i);
    assert.match(rewardOfferCopy(es,'ios').qualifier,/Apple/);
  });
}
test('Details separate from plan selection, checkout unchanged in source',()=>{
  const p=fs.readFileSync(path.join(root,'app/subscription.tsx'),'utf8');
  const cardEnd=p.indexOf('</TouchableOpacity>\n            ))}');
  const details=p.indexOf('{showRewardOfferDetails && (');
  const checkout=p.indexOf('onPress={handleSubscribe}',details);
  assert.ok(cardEnd>0 && details>cardEnd && checkout>details);
  assert.match(p,/plan === 'monthly' && mayAdvertiseReward\(rewardOfferStatus/);
  assert.match(p,/showRewardOfferDetails = mayAdvertiseReward\(rewardOfferStatus, resolvedMonthlyPkg\?\.product\?\.subscriptionPeriod, resolvedMonthlyPkg\?\.product\?\.identifier\)/);
  assert.match(p,/accessibilityState=\{\{expanded:showRewardDetails,disabled:purchasing\}\}/);
  assert.match(p,/sdk\.purchasePackage\(pkg\)/);
});
const contract=require('../features/rewards/contract.ts');
test('No disclosures outside verified monthly treatment; 24/25-day tracking',()=>{
  const offer={offerEnabled:true,offerProductId:'Monthly_MG'};
  assert.equal(contract.mayAdvertiseReward(null,'P1M','Monthly_MG'),false);
  assert.equal(contract.mayAdvertiseReward({...offer,offerEnabled:false,offerProductId:null},'P1M','Monthly_MG'),false);
  assert.equal(contract.mayAdvertiseReward(offer,'P1Y','Monthly_MG'),false);
  assert.equal(contract.mayAdvertiseReward(offer,'P1M','other'),false);
  assert.equal(contract.mayAdvertiseReward(offer,'P1M','Monthly_MG'),true);
  assert.equal(contract.remainingRewardDays({qualifyingDays:24}),1);
  assert.equal(contract.remainingRewardDays({qualifyingDays:25}),0);
});
