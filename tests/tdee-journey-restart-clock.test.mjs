import test from 'node:test';
import assert from 'node:assert/strict';
import {withMaterialEvidence} from './material-anchor-fixture.mjs';
import {rulesFixture,actor,hash,now,id} from './rules14-fixture.mjs';
import {runRules14WithAnchor as run,RULES14_RPC} from '../release-candidates/tdee-adaptive-review/rules14Runtime.ts';
import {RATE_ANCHOR_RPC as R} from '../release-candidates/tdee-adaptive-review/rateAnchorBootstrap.ts';
import {journeyTdeeReconfirmation} from '../utils/journeyTdeeReconfirmation.ts';
const DAY=86400000,newGoalId='77777777-7777-4777-8777-777777777777',newRequest='88888888-8888-4888-8888-888888888888';
const accepted=now-14*DAY, iso=t=>new Date(t).toISOString(), start=iso(accepted).slice(0,10), jhash='b'.repeat(64);
const baseGoal=rulesFixture().snapshot.currentGoal;
const oldGoal={...baseGoal,start_journey_date:'2026-10-01'};
const restarted={...oldGoal,id:newGoalId,created_at:iso(accepted),updated_at:iso(accepted),start_date:start,start_journey_date:start};
const baseSource=(g,rid,count,at,head=null)=>withMaterialEvidence({version:'accepted-goal-rate-anchor-source-v1',ownerId:actor,actionable:false,capturedAt:iso(at),existingAnchor:head,currentGoal:structuredClone(g),currentProfile:{id:actor,onboarding_completed:true,updated_at:g.updated_at,journey_start_date:g.start_journey_date,journey_restart_count:count,date_of_birth:'1990-01-01',timezone:'UTC'},currentProfileFingerprint:hash,profileBinding:hash,journeyBinding:count?jhash:hash,receipt:{user_id:actor,request_id:rid,goal_id:g.id,goal_snapshot:structuredClone(g),profile_fingerprint:hash,created_at:g.created_at,payload:{operation:count?'manual_goal':'initial_onboarding'}}});
function stateAt(t,h,hasNewDiary=true){
 const x=rulesFixture(),s=x.snapshot,a=h.anchor,today=iso(t).slice(0,10);
 const eligible=d=>d.date<today;
 s.capturedAt=iso(t-1000);s.observation.capturedAt=s.capturedAt;s.observation.context.today=today;s.observation.context.nextReviewDate=iso(t+DAY).slice(0,10);
 Object.assign(s.profile,{journeyStartDate:start,journeyRestartCount:1,updatedAt:restarted.updated_at});
 s.observation.sources.journeyStartDate=start;
 s.currentGoal=structuredClone(restarted);s.observation.context.currentGoal=structuredClone(restarted);
 const q=s.observation.sources;
 q.checkIns=q.checkIns.filter(eligible);
 q.meals=q.meals.filter(eligible);
 const meals=new Map(q.meals.map(m=>[m.id,m.date]));
 q.items=q.items.filter(i=>meals.has(i.meal_id));
 for(const w of q.checkIns)if(w.date<start)w.weight=160;
 for(const i of q.items)if(meals.get(i.meal_id)<start)i.calories=2700;
 s.observation.counts={...s.observation.counts,checkIns:q.checkIns.length,meals:q.meals.length,items:q.items.length};
 Object.assign(s.readiness,{today,capturedAt:s.capturedAt,journeyBinding:jhash,days:s.readiness.days.filter(d=>eligible(d)&&d.date>=start).map(d=>({...d,hasValidLoggedIntake:hasNewDiary}))});
 Object.assign(s.profileSupport,{today,journeyBinding:jhash});
 Object.assign(x.history,{capturedAt:t,anchorReference:{ownerId:actor,version:h.version,sourceRequestId:h.sourceRequestId,sourceGoalId:h.sourceGoalId},baselineAcceptedAt:a.acceptedAt,baselineIntakeKcal:a.baselineIntakeKcal,anchorSnapshot:a,currentGoal:structuredClone(restarted)});
 Object.assign(x.choice,{capturedAt:iso(t),goalId:restarted.id,goalUpdatedAt:restarted.updated_at,journeyBinding:jhash});
 Object.assign(x.choice.choice,{goalUpdatedAt:restarted.updated_at,journeyBinding:jhash,recordedAt:iso(t-10000)});
 return x;
}
test('virtual journey restart: old baseline retained, new confirmation starts its own clock, day 13 holds and day 14 can propose',async()=>{
 let current=accepted-DAY, source=baseSource(oldGoal,actor,0,current),appends=[],issues=[],calls=[],hasNewDiary=true;
 const p={now:()=>current,newProposalId:()=>id,rpc:async(name,args)=>{
  calls.push(name);
  if(name===R.source)return {...structuredClone(source),capturedAt:iso(current)};
  if(name===R.append){
   assert.equal(args.p_expected_version,appends.length);
   const h={kind:'rate_anchor_head',ownerId:actor,version:appends.length+1,sourceRequestId:args.p_anchor.sourceReceipt.requestId,sourceGoalId:args.p_anchor.initialGoalId,anchor:structuredClone(args.p_anchor)};
   appends.push(h);source.existingAnchor=h;
   return {ownerId:actor,version:h.version,sourceRequestId:h.sourceRequestId,sourceGoalId:h.sourceGoalId,anchor:h.anchor,actionable:false};
  }
  if(name===RULES14_RPC.source){
   if(source.existingAnchor.anchor.journeyRestartCount!==source.currentProfile.journey_restart_count)
    return {version:'rules14-source-unavailable-v1',ownerId:actor,reason:'baseline_reconfirmation_required',actionable:false};
   return stateAt(current,source.existingAnchor,hasNewDiary);
  }
  if(name===RULES14_RPC.issue){issues.push(args.p_record);return {status:'stored',ownerId:actor,digest:args.p_record.digest,record:args.p_record};}
  throw Error('Unexpected RPC: '+name);
 }};
 assert.equal((await run(actor,p)).reason,'calibration_required');
 const h1=structuredClone(appends[0]);current=accepted;
 source=baseSource(restarted,newRequest,1,current,appends[0]);
 const receipt=source.receipt;
 source.receipt=baseSource(oldGoal,actor,0,current).receipt;
 assert.equal((await run(actor,p)).reason,'baseline_reconfirmation_required');
 assert.equal(appends.length,1);
 source.receipt=receipt;
 assert.equal((await run(actor,p)).reason,'calibration_required');
 assert.equal(appends.length,2);assert.deepEqual(appends[0],h1);
 assert.equal(appends[1].anchor.journeyRestartCount,1);
 assert.equal(appends[1].anchor.acceptedAt,accepted);
 assert.equal(appends[1].anchor.earliestReviewAt,now);
 current=now-DAY;
 assert.equal((await run(actor,p)).reason,'review_cooldown');assert.equal(issues.length,0);
 current=now-1;
 const day13=await run(actor,p);assert.equal(day13.reason,'review_cooldown');assert.equal(issues.length,0);
 current=now;hasNewDiary=false;
 assert.equal((await run(actor,p)).reason,'observed_log_days_insufficient');assert.equal(issues.length,0);
 hasNewDiary=true;
 const day14=await run(actor,p);assert.equal(day14.reason,'review_available',JSON.stringify(day14));
 assert.equal(appends.length,2);assert.equal(issues.length,1);
 const proposal=issues[0].payload;
 assert.equal(proposal.anchorReference.version,2);
 assert.equal(proposal.journeyBinding,jhash);
 assert.ok(proposal.decision.windowStart>=start);
 assert.equal(source.currentGoal.daily_calories,oldGoal.daily_calories,'no mutation based on estimate alone');
});
test('the confirmation control uses exact saved values and requires a current paid owner and new journey',()=>{
 const profile={id:actor,journey_start_date:start,journey_restart_count:1};
 const attention={version:'dashboard-attention-v1',ownerId:actor,capturedAt:iso(accepted-10),expiresAt:accepted+30000,premium:true,status:'none',reason:'baseline_required',proposal:null,actionable:false};
 assert.deepEqual(journeyTdeeReconfirmation(profile,restarted,attention,accepted),{daily_calories:2000,protein_g:150,carbs_g:215,fats_g:60,fiber_g:30});
 for(const patch of [{premium:false},{ownerId:newGoalId},{expiresAt:accepted},{status:'attention'},{reason:'no_change'},{capturedAt:'invalid'},{actionable:true}])
  assert.equal(journeyTdeeReconfirmation(profile,restarted,{...attention,...patch},accepted),null);
 assert.equal(journeyTdeeReconfirmation({...profile,journey_restart_count:0},restarted,attention,accepted),null);
});
