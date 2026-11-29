import test from 'node:test';
import assert from 'node:assert/strict';
import {actor,now,id} from './rules14-fixture.mjs';
import {intakeFixture,intakeCases,same} from './rules14-intake-gap-fixture.mjs';
import {decideRules14} from '../release-candidates/tdee-adaptive-review/rules14Decision.ts';
import {dashboardAttentionFromSource} from '../release-candidates/tdee-adaptive-review/dashboardAttention.ts';
import {runRules14ForReview,RULES14_RPC} from '../release-candidates/tdee-adaptive-review/rules14Runtime.ts';
import {createSnapshotHttpHandler} from '../release-candidates/tdee-adaptive-review/snapshotHttpHandler.ts';
import {parseRules14Hold,rules14HoldCopy} from '../utils/rules14Hold.ts';
import {parseTdeeDashboardAttention} from '../utils/tdeeDashboardAttention.ts';

for(const [name,days,expected,direction] of intakeCases)test(name,()=>{
 const x=intakeFixture(days,direction),d=decideRules14(x.snapshot,actor,x.history,x.policy,now);
 if(expected==='raise'||expected==='reduce'){
  assert.equal(d.kind,'rules14_candidate',JSON.stringify(d));
  assert.equal(Math.sign(d.deltaKcal),expected==='raise'?1:-1);
  assert.equal(d.requiresExplicitAcceptance,true);
  assert.equal('observedDailyCalories' in d.loggedIntake,false);
 }else assert.deepEqual({kind:d.kind,reason:d.reason,actionable:d.actionable},{kind:'hold',reason:expected,actionable:false});
});

test('real producer and HTTP do not issue; existing app parser offers bilingual diary guidance',async()=>{
 const x=intakeFixture(same(14,1400)),calls=[];
 const handler=createSnapshotHttpHandler(()=>runRules14ForReview(actor,{rpc:async(name)=>{
  calls.push(name);assert.equal(name,RULES14_RPC.source);return x;
 },now:()=>now,newProposalId:()=>id}),[]);
 const response=await handler(new Request('https://example.test/?mode=adaptive-review-v1',{method:'POST',headers:{Authorization:'Bearer synthetic'}}));
 assert.equal(response.status,200);
 const body=await response.json();
 assert.equal(body.proposal,null);
 assert.equal(body.actionable,false);
 assert.equal(parseRules14Hold(body).holdReason,'intake_target_adherence_gap');
 assert.match(rules14HoldCopy('intake_target_adherence_gap','es').next,/Revisa tus registros/);
 assert.match(rules14HoldCopy('intake_target_adherence_gap','en').next,/Review your food records/);
 assert.deepEqual(calls,[RULES14_RPC.source]);
});

test('passive dashboard keeps installed v1 client compatible and does not advertise an adjustment',()=>{
 for(const [n,reason] of [[1400,'insufficient_data'],[2000,'review_needed']]){
  const x=intakeFixture(same(14,n));
  x.snapshot.observation.context.analysisMode='automatic-v1';
  const r=dashboardAttentionFromSource(x,actor,true,now);
  assert.equal(r.reason,reason);
  assert.equal(r.proposal,null);
  assert.ok(parseTdeeDashboardAttention(r,actor,now));
 }
});
