import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isReviewedPremiumRequired} from '../utils/reviewedPlanAccessError.mjs';
const response=(status,error)=>({context:new Response(JSON.stringify({error}),{status})});
test('shows Premium explanation only for verified entitlement denial',async()=>{
  assert.equal(await isReviewedPremiumRequired(response(403,'premium_required')),true);
  for(const e of [response(403,'not_owner'),response(503,'premium_required'),response(401,'premium_required'),
    {message:'premium_required'}, {context:new Response('invalid',{status:403})},null]) {
    assert.equal(await isReviewedPremiumRequired(e),false);
  }
});
test('denial is scoped and cannot render a plan or calendar',()=>{
  const s=readFileSync('components/ReviewedPlanSetupGate.tsx','utf8');
  assert.match(s,/await isReviewedPremiumRequired\(error\)[\s\S]*current && owner\.current === user/);
  assert.match(s,/accessIssue\.owner===owner\.current&&accessIssue\.preview===previewId/);
  assert.match(s,/plan \? <>[\s\S]*<ReviewedSavedCalendar/);
  assert.match(s,/No pudimos confirmar Premium para esta cuenta\. No se asignó ningún día\./);
});
