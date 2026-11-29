import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {diaryReviewDate,parseDiaryDayReview} from '../utils/diaryDayReview.ts';
import {intakeFixture,same} from './rules14-intake-gap-fixture.mjs';
import {actor,now} from './rules14-fixture.mjs';
import {decideRules14} from '../release-candidates/tdee-adaptive-review/rules14Decision.ts';

test('leap day and dated response are owner- and action-bound',()=>{
 const date='2024-02-29',d=diaryReviewDate(date);
 assert.deepEqual([d.getFullYear(),d.getMonth(),d.getDate(),d.getHours()],[2024,1,29,12]);
 assert.equal(diaryReviewDate('2026-02-29'),null);
 const msg={ownerId:actor,date,status:'offered',contentHash:'a'.repeat(64),canConfirm:true,expiresAt:now+60_000};
 assert.deepEqual(parseDiaryDayReview(msg,actor,'claim'),msg);
 for(const [m,owner,act,day] of [[msg,'wrong','claim',date],[msg,actor,'read',date],[msg,actor,'claim','2024-02-28'],[{...msg,contentHash:'z'},actor,'claim',date],[{...msg,expiresAt:null},actor,'claim',date]]) assert.throws(()=>parseDiaryDayReview(m,owner,act,day),/unverified/);
 assert.equal(parseDiaryDayReview(null,actor,'claim'),null);
});

const evaluate=x=>decideRules14(x.snapshot,actor,x.history,x.policy,now);
const sample=()=>intakeFixture(same(14,1400));
test('current known confirmations lift only the low-logs hold, not explicit acceptance',()=>{
 const x=sample(), r=x.snapshot.readiness;
 assert.equal(evaluate(x).reason,'intake_target_adherence_gap');
 r.diaryConfirmedDays=r.days.slice(-5).map(d=>d.date);
 assert.equal(evaluate(x).reason,'intake_target_adherence_gap');
 r.diaryConfirmedDays=r.days.slice(-6).map(d=>d.date);
 const d=evaluate(x);
 assert.equal(d.kind,'rules14_candidate');
 assert.equal(d.deltaKcal,150);
 assert.equal(d.requiresExplicitAcceptance,true);
 assert.equal(d.actionable,false);
 assert.equal(d.loggedIntake.completenessEstablished,false);
 assert.equal('diaryConfirmedDays' in d.loggedIntake,false);
});
test('known incomplete days do not enter the mean; coverage floor and cooldown still apply',()=>{
 const x=intakeFixture([500,...same(13,2000)]),r=x.snapshot.readiness;
 r.days.at(-14).hasValidLoggedIntake=false;
 const d=evaluate(x);
 assert.equal(d.kind,'rules14_candidate');
 assert.equal(d.loggedIntake.averageLoggedCaloriesOnObservedDays,2000);
 assert.equal(d.loggedIntake.validCalorieDayCount,13);
 r.days.slice(-14,-9).forEach(day=>{day.hasValidLoggedIntake=false;});
 assert.equal(evaluate(x).reason,'observed_log_days_insufficient');
 x.history.baselineAcceptedAt=now-7*86400000;
 assert.equal(evaluate(x).reason,'review_cooldown');
});
test('the same small card opens the actual existing date handler on each platform',()=>{
 for(const n of ['index.tsx','index.ios.tsx','index.android.tsx','index.web.tsx']){
  const s=fs.readFileSync(new URL('../app/(tabs)/(home)/'+n,import.meta.url),'utf8');
  assert.match(s,/<DiaryDayReviewCard .*onOpenDate=\{setSelectedDate\}/,n);
 }
 const c=fs.readFileSync(new URL('../components/DiaryDayReviewCard.tsx',import.meta.url),'utf8');
 assert.match(c,/onOpenDate\(target\)/);
 assert.doesNotMatch(c,/Modal|Alert\.alert|router\.(push|replace)|Notifications/);
});
