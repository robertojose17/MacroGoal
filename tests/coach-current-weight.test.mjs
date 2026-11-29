import test from 'node:test';
import assert from 'node:assert/strict';
import {coachCurrentWeight as read,coachCurrentWeightPrompt as prompt} from '../supabase/functions/ai-coach/coach-current-weight.ts';
const today='2026-11-29',kg=87.271171988;
test('latest checked-in weight overrides the stale profile mirror, including fractional lbs',()=>{
 const weight=read([{date:'2026-11-24',weight:89},{date:today,weight:kg},{date:'2026-11-30',weight:99}],88.904,today);
 assert.equal(weight.source,'check_in');assert.match(prompt(weight,'lb'),/Current weight: 192.4 lb/);
 assert.match(prompt(weight,'kg'),/87.3 kg/);assert.doesNotMatch(prompt(weight,'lb'),/196/);
});
test('fallback is explicit, missing and failed reads never claim a current value',()=>{
 assert.match(prompt(read([{date:today,weight:null}],88.904,today),'lb'),/Profile fallback: 196 lb/);
 assert.match(prompt(read(null,88.904,today,true),'lb'),/unknown/);
 assert.equal(read([{date:today,weight:false}],null,today),null);
});
