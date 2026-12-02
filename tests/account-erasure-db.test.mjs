import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(process.env.PGLITE_MODULE
  ? pathToFileURL(process.env.PGLITE_MODULE).href : '@electric-sql/pglite');
const sql = await readFile(new URL('../supabase/proposed/account-erasure-v1.sql', import.meta.url), 'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const a = id(1), b = id(2), meal = id(3), mealB = id(4), missingProfile = id(5);
const prior = '00000000-0000-4000-8000-000000000000';
const { fixture, equal, ok } = { fixture: new PGlite(), equal: assert.equal, ok: assert.ok };
const query = async (s, p = []) => (await fixture.query(s, p)).rows;
const scalar = async (s, p = []) => Object.values((await query(s,p))[0])[0];

test('SQL integration: role isolation, exact scope, media drain, retry, two accounts and cascading data', async t => {
  t.after(() => fixture.close());
  await fixture.exec(`
    create role anon;create role authenticated;create role service_role;
    create schema auth;create schema storage;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema storage to authenticated;
    create table auth.users(id uuid primary key, is_anonymous boolean not null default false);
    create table public.users(id uuid primary key references auth.users on delete cascade,is_admin boolean);
    create table public.check_ins(user_id uuid references auth.users on delete cascade);
    create table public.meals(id uuid primary key,user_id uuid references auth.users on delete cascade);
    create table public.meal_items(id uuid primary key default gen_random_uuid(),meal_id uuid references public.meals on delete cascade);
    create table public.evidence_events(item_id uuid references public.meal_items on delete cascade);
    create table storage.objects(bucket_id text,name text,owner_id text, owner uuid, is_versioned boolean, archived_at timestamptz);
    alter table storage.objects enable row level security;
    grant insert on storage.objects to authenticated;
    create policy fixture_upload on storage.objects for insert to authenticated with check(true);
  `);
  for (const [table, columns] of Object.entries({
    'public.affiliate_profiles':'user_id uuid', 'public.affiliate_commissions':'customer_user_id uuid',
    'public.affiliate_applications':'reviewed_by uuid', 'public.affiliate_payouts':'created_by uuid',
    'public.affiliate_settings':'updated_by uuid','public.referral_codes':'affiliate_approved_by uuid',
    'public.referral_commissions':'referrer_id uuid,referred_id uuid',
    'entitlement_cache_candidate.observation_bindings':'approved_actor uuid',
    'entitlement_cache_candidate.tester_bindings':'approved_actor uuid',
    'entitlement_cache_candidate.scopes':'owner_id uuid', 'entitlement_cache_candidate.provider_events':'owner_id uuid,secondary_owner_id uuid',
    'public.revenuecat_events':'app_user_id text,original_app_user_id text,user_id uuid references auth.users on delete cascade',
    'public.coach_chat_messages':'user_id text', 'public.coach_experiments':'user_id text', 'public.coach_insights':'user_id text',
    'public.coach_sessions':'user_id text', 'public.coach_state':'user_id text',
    'public.subscriptions':'user_id text,revenuecat_app_user_id text,revenuecat_original_app_user_id text',
    'public.foods':'created_by uuid', 'public.meal_recipes':'created_by uuid', 'public.food_submissions':'submitted_by_user_id uuid',
    'public.progress_post_media':'owner_id uuid', 'public.bug_reports':'user_id uuid',
    'public.estimator_corrections':'user_id uuid','public.food_usage_logs':'user_id uuid',
    'public.onboarding_events':'user_id uuid','public.onboarding_funnel':'user_id uuid',
    'coach_action_private.proposals':'user_id uuid',
    'macrogoal_food_private.selected_nutrition_claims_v1':'user_id uuid',
    'macrogoal_snapshot_review_private.receipts':'owner_id uuid','macrogoal_snapshot_review_private.proposals':'owner_id uuid',
    'macrogoal_snapshot_review_private.eligibility':'owner_id uuid','macrogoal_snapshot_review_private.anchors':'owner_id uuid',
    'tdee_automatic_private.daily':'owner_id uuid','tdee_ui_test_private.demo_runs':'owner_id uuid','tdee_ui_test_private.runs':'owner_id uuid',
    'public.unbound_package_photo_v1':'owner_id uuid','public.unbound_package_photo_testers_v1':'owner_id uuid','mg_eval_20261015.attempts':'user_id uuid',
  })) await fixture.exec(`create schema if not exists ${table.split('.')[0]};create table ${table}(${columns});`);
  await fixture.exec(`
    create schema macrogoal_diary_review_private;
    create table macrogoal_diary_review_private.responses (
      owner_id uuid not null references public.users(id) on delete cascade,
      day date not null, state text not null, content_hash text not null, primary key(owner_id,day)
    );
    create schema macrogoal_observed_private;
    create table macrogoal_observed_private.settings(user_id uuid primary key references auth.users on delete cascade,enabled boolean not null);
    create schema tdee_scheduler_private;
    create table tdee_scheduler_private.selector_cursor (singleton boolean primary key,after_owner uuid,revision bigint not null);
    create table tdee_automatic_private.selector_cursor (singleton boolean primary key,after_owner uuid,revision bigint not null);
  `);
  await fixture.exec(sql);
  await query('insert into auth.users(id) values ($1),($2),($3)', [a,b,missingProfile]);
  await query('insert into public.users values ($1,false),($2,false)', [a,b]);
  await query('insert into public.check_ins values ($1),($2)', [a,b]);
  await query('insert into public.bug_reports values ($1),($2)', [a,b]);
  await query('insert into public.meals values ($1,$2),($3,$4)', [meal,a,mealB,b]);
  await query('insert into public.meal_items(meal_id) values ($1),($2)', [meal,mealB]);
  await query('insert into public.evidence_events select id from public.meal_items');
  await query(`insert into macrogoal_diary_review_private.responses values
    ($1,'2026-12-01','incomplete',repeat('1',64)),($2,'2026-12-01','complete',repeat('2',64))`,[a,b]);
  await query('insert into auth.users(id) values($1)',[prior]);
  await query('insert into public.users values($1,false)',[prior]);
  await query('insert into macrogoal_observed_private.settings values($1,true),($2,true),($3,true)',[prior,a,b]);
  await query('insert into tdee_scheduler_private.selector_cursor values(true,$1,20)',[a]);
  await query('insert into tdee_automatic_private.selector_cursor values(true,$1,35)',[b]);
  await query(`insert into storage.objects(bucket_id,name,owner_id) values
    ('check-in-photos',$1,null),('check-in-photos',$2,$3),('recipe-images',$4,null)`, [a+'/photo.jpg',b+'/photo.jpg',b,a+'/catalog.png']);
  for (const r of ['anon','authenticated']) {
    await fixture.exec(`set role ${r}`);
    await assert.rejects(query('select public.account_erasure_request_v1($1)',[b]), /permission denied/);
  }
  await fixture.exec('set role service_role');
  equal(await scalar('select public.account_erasure_media_allowed_v1($1)',[a]),true);
  const request = await scalar('select public.account_erasure_request_v1($1)', [a]);
  equal(await scalar('select public.account_erasure_request_v1($1)',[a]), request);
  equal(await scalar('select public.account_erasure_media_allowed_v1($1)',[a]),false);
  equal(await scalar('select public.account_erasure_media_allowed_v1($1)',[b]),true);
  await fixture.exec('set role authenticated');
  await query("select set_config('request.jwt.claim.sub',$1,false)",[a]);
  await assert.rejects(query("insert into storage.objects(bucket_id,name,owner_id) values ('check-ins','late.jpg',$1)",[a]), /row-level security/);
  await query("select set_config('request.jwt.claim.sub',$1,false)",[b]);
  await query("insert into storage.objects(bucket_id,name,owner_id) values ('check-ins','control.jpg',$1)",[b]);
  await fixture.exec('set role service_role');
  ok(await scalar('select public.account_erasure_request_v1($1)',[missingProfile]));
  await assert.rejects(query('select public.account_erasure_request_v1($1)', [id(999)]), /Account required/);
  const claim = async (list) => query('select * from public.account_erasure_claim_v1($1::uuid[])', [list]);
  equal((await claim([b])).length, 0);
  const [first] = await claim([a]);
  await fixture.exec('reset role');
  await query('insert into public.subscriptions(user_id) values ($1)', [a]);
  await fixture.exec('set role service_role');
  await assert.rejects(query('select public.account_erasure_guard_v1($1,$2)',[request,first.lease_id]), /unresolved retention/);
  await fixture.exec('reset role');
  await query('delete from public.subscriptions where user_id=$1',[a]);
  await fixture.exec('set role service_role');
  equal(first.user_id,a);
  equal(first.locked,false);
  equal((await claim([a])).length,0);
  const receipt = (opt, fail = null, lease = first.lease_id) =>
    scalar('select public.account_erasure_finish_v1($1,$2,$3,$4)',[request,lease,opt,fail]);
  await assert.rejects(receipt('locked',null,id(999)));
  equal(await receipt('locked'),true);
  equal((await claim([a])).length,0);
  await fixture.exec('reset role');
  await query(`update macrogoal_erasure_private.requests
    set locked_at=now()-interval '4 hours',next_attempt=now()-interval '1 second' where id=$1`,[request]);
  await fixture.exec('set role service_role');
  const [second] = await claim([a]);
  const p = [request,second.lease_id];
  equal(second.locked,true);
  assert.deepEqual(await query('select * from public.account_erasure_objects_v1($1,$2)',p),[
    {bucket:'check-in-photos',name:a+'/photo.jpg'},
  ]);
  await assert.rejects(receipt('complete',null,second.lease_id),/Erasure is incomplete/);
  await assert.rejects(query('select public.account_erasure_clean_v1($1,$2)',p),/Storage has not drained/);
  equal(await receipt('retry','storage_remove',second.lease_id),true);
  equal((await claim([a])).length,0);
  await fixture.exec('reset role');
  equal(await scalar('select last_failure from macrogoal_erasure_private.requests where id=$1',[request]),'storage_remove');
  // Simulated Storage API delete and wait (no direct production storage.objects mutation).
  await query('delete from storage.objects where name=$1',[a+'/photo.jpg']);
  await query('update macrogoal_erasure_private.requests set next_attempt=now()-interval \'1 second\' where id=$1',[request]);
  await fixture.exec('set role service_role');
  const [third] = await claim([a]);
  equal(await scalar('select public.account_erasure_clean_v1($1,$2)',[request,third.lease_id]),true);
  await fixture.exec('reset role');
  equal(await scalar('select after_owner from tdee_scheduler_private.selector_cursor'),a);
  // Simulated Auth Admin delete with ordinary foreign keys.
  await query('delete from auth.users where id=$1',[a]);
  equal(await receipt('complete',null,third.lease_id),true);
  equal(await scalar('select user_id from macrogoal_erasure_private.requests where id=$1',[request]),null);
  for (const name of ['auth.users','public.users','public.check_ins','public.meals','public.meal_items','public.evidence_events','public.bug_reports']) {
    const where = name==='auth.users' ? ' where id not in ($1,$2)' : name==='public.users' ? ' where id<>$1' : '';
    const params = name==='auth.users' ? [prior,missingProfile] : name==='public.users' ? [prior] : [];
    equal(await scalar(`select count(*)::int from ${name}${where}`,params),1);
  }
  equal(await scalar('select count(*)::int from storage.objects'),3);
  equal(await scalar('select id from auth.users where id=$1',[b]),b);
  assert.deepEqual(await query('select owner_id,state,content_hash from macrogoal_diary_review_private.responses'),
    [{owner_id:b,state:'complete',content_hash:'2'.repeat(64)}]);
  assert.deepEqual(await query('select after_owner,revision::int from tdee_scheduler_private.selector_cursor'),
    [{after_owner:prior,revision:21}]);
  assert.deepEqual(await query('select after_owner,revision::int from tdee_automatic_private.selector_cursor'),
    [{after_owner:b,revision:35}]);
  // Same keyset comparison used by the deployed scheduler, but no jobs are run.
  equal(await scalar(`select s.user_id from macrogoal_observed_private.settings s, tdee_scheduler_private.selector_cursor c
    where s.enabled and s.user_id>c.after_owner order by s.user_id limit 1`),b);
  // A second completion covers an Auth-only identity and mirrors the two cursors:
  // only the automatic cursor varies; the scheduler's unrelated position is untouched.
  await query('update tdee_automatic_private.selector_cursor set after_owner=$1 where singleton',[missingProfile]);
  await query('update tdee_scheduler_private.selector_cursor set after_owner=$1 where singleton',[b]);
  await query(`update macrogoal_erasure_private.requests set locked_at=now()-interval '4 hours'
    where user_id=$1`,[missingProfile]);
  await fixture.exec('set role service_role');
  const [other] = await claim([missingProfile]);
  await fixture.exec('reset role');
  await query('delete from auth.users where id=$1',[missingProfile]);
  equal(await scalar('select public.account_erasure_finish_v1($1,$2,$3,$4)',
    [other.request_id,other.lease_id,'complete',null]),true);
  assert.deepEqual(await query('select after_owner,revision::int from tdee_scheduler_private.selector_cursor'),
    [{after_owner:b,revision:21}]);
  assert.deepEqual(await query('select after_owner,revision::int from tdee_automatic_private.selector_cursor'),
    [{after_owner:b,revision:36}]);

});
