// Run explicitly with node --test docs/qa/build-660-scanner-erasure.mjs.
// Acceptance gate, not a passing baseline: all four cases must pass before hosted QA.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(process.env.PGLITE_MODULE
  ? pathToFileURL(process.env.PGLITE_MODULE).href : '@electric-sql/pglite');
const sql = await readFile(new URL('../../supabase/proposed/account-erasure-v1.sql', import.meta.url), 'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const a = id(1), b = id(2), meal = id(3), mealB = id(4), missingProfile = id(5);
const prior = '00000000-0000-4000-8000-000000000000';
const pgcryptoURL = new URL('./contrib/pgcrypto.js', process.env.PGLITE_MODULE
  ? pathToFileURL(process.env.PGLITE_MODULE) : import.meta.resolve('@electric-sql/pglite'));
const { pgcrypto } = await import(pgcryptoURL.href);
const { fixture, equal, ok } = { fixture: new PGlite({extensions:{pgcrypto}}), equal: assert.equal, ok: assert.ok };
const query = async (s, p = []) => (await fixture.query(s, p)).rows;
const scalar = async (s, p = []) => Object.values((await query(s,p))[0])[0];

test('SQL acceptance: an abandoned scanner photo must not block or escape deletion', async t => {
  t.after(() => fixture.close());
  await fixture.exec(`
    create role anon;create role authenticated;create role service_role;
    create schema auth;create schema storage;create schema extensions;
    create extension pgcrypto with schema extensions;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema storage to authenticated;
    create table auth.users(id uuid primary key, is_anonymous boolean not null default false);
    create table public.users(id uuid primary key references auth.users on delete cascade,is_admin boolean,user_type text default 'free',updated_at timestamptz);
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
    'public.revenuecat_events':'id uuid default gen_random_uuid(),app_user_id text,original_app_user_id text,user_id uuid references auth.users on delete cascade,raw_event jsonb,event_data jsonb',
    'public.coach_chat_messages':'user_id text', 'public.coach_experiments':'user_id text', 'public.coach_insights':'user_id text',
    'public.coach_sessions':'user_id text', 'public.coach_state':'user_id text',
    'public.subscriptions':'user_id text primary key,revenuecat_app_user_id text,revenuecat_original_app_user_id text,stripe_subscription_id text,stripe_customer_id text,status text not null default \'active\'',
    'public.foods':'created_by uuid', 'public.meal_recipes':'created_by uuid', 'public.food_submissions':'submitted_by_user_id uuid,status text,food_item_id uuid,photo_front_url text,photo_label_url text,extracted_data jsonb','public.food_items':'image_url text',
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
  // Fixture-only override for the broader regression suite. The native SQL
  // test exercises the exact singleton gate without overriding it.
  await fixture.exec("create or replace function macrogoal_erasure_private.qa_actor_allowed(a uuid) returns boolean language sql stable as 'select true'");

  async function isolated(run) {
    await fixture.exec('begin');
    try {
      await query('insert into auth.users(id) values ($1),($2)',[a,b]);
      await query('insert into public.users(id,is_admin) values ($1,false),($2,false)',[a,b]);
      await run();
    } finally { await fixture.exec('rollback'); }
  }
  const path = 'submissions/'+a+'/1796227200000_front.jpg';
  const url = 'https://example.invalid/storage/v1/object/public/food-photos/'+path;
  const enqueue = () => scalar('select public.account_erasure_request_v1($1)',[a]);
  const rejectStatement = async (run, matches) => {
    await fixture.exec('savepoint rejection');
    try { await assert.rejects(run, matches); }
    finally { await fixture.exec('rollback to savepoint rejection'); await fixture.exec('release savepoint rejection'); }
  };

  await t.test('retains an existing shared catalog photo and honors the other owner', () => isolated(async () => {
    await query("insert into storage.objects(bucket_id,name,owner_id) values ('food-photos',$1,$2)",[path,a]);
    await query('insert into public.food_items(image_url) values($1)',[url]);
    await rejectStatement(enqueue,/unresolved retention/);
    assert.equal(await scalar('select image_url from public.food_items'),url);
    assert.equal(await scalar('select count(*)::int from macrogoal_erasure_private.requests'),0);
    assert.equal(await scalar('select count(*)::int from storage.objects'),1);
    assert.equal(await scalar('select macrogoal_erasure_private.billing_blocked($1)',[b]),false);
  }));
  await t.test('does not erase a path with conflicting ownership metadata', () => isolated(async () => {
    await query("insert into storage.objects(bucket_id,name,owner_id) values ('food-photos',$1,$2)",[path,b]);
    await rejectStatement(enqueue,/unresolved retention/);
    assert.equal(await scalar('select owner_id from storage.objects'),b);
  }));
  await t.test('can erase a pending private submission but prevents it from being published mid-delete', () => isolated(async () => {
    const otherUrl='https://example.invalid/storage/v1/object/public/food-photos/'+path.replace(a,b);
    await query("insert into storage.objects(bucket_id,name,owner_id) values ('food-photos',$1,$2)",[path,a]);
    await query("insert into public.food_submissions(submitted_by_user_id,status,photo_front_url) values ($1,'pending',$2),($3,'pending',$4)",[a,url,b,otherUrl]);
    const request=await enqueue();
    await rejectStatement(()=>query("update public.food_submissions set status='approved' where submitted_by_user_id=$1",[a]),/no longer available/);
    await rejectStatement(()=>query("insert into public.food_items(image_url) values ($1)",[url]),/no longer available/);
    await query("insert into public.food_items(image_url) values ($1)",[otherUrl]);
    const [first]=await query('select * from public.account_erasure_claim_v1($1::uuid[])',[[a]]);
    await scalar("select public.account_erasure_finish_v1($1,$2,'locked',null)",[request,first.lease_id]);
    await query("update macrogoal_erasure_private.requests set locked_at=now()-interval '4 hours',next_attempt=now()-interval '1 second' where id=$1",[request]);
    const [after]=await query('select * from public.account_erasure_claim_v1($1::uuid[])',[[a]]);
    // Simulated Storage API removal; never manually delete storage.objects in production.
    await query('delete from storage.objects where name=$1',[path]);
    await scalar('select public.account_erasure_clean_v1($1,$2)',[request,after.lease_id]);
    assert.deepEqual(await query('select submitted_by_user_id from public.food_submissions'),[{submitted_by_user_id:b}]);
    assert.equal(await scalar('select image_url from public.food_items'),otherUrl);
    await query('delete from auth.users where id=$1',[a]);
    await scalar("select public.account_erasure_finish_v1($1,$2,'complete',null)",[request,after.lease_id]);
    await rejectStatement(()=>query("insert into public.food_items(image_url) values ($1)",[url]),/no longer available/);
  }));
  await t.test('an authenticated user can submit their own scanner upload but not another account’s', () => isolated(async () => {
    await fixture.exec('set local role authenticated');
    await query("select set_config('request.jwt.claim.sub',$1,true)",[b]);
    await rejectStatement(()=>query("insert into storage.objects(bucket_id,name,owner_id) values ('food-photos',$1,$2)",[path,b]),/row-level security/);
    await query("insert into storage.objects(bucket_id,name,owner_id) values ('food-photos',$1,$2)",[path.replace(a,b),b]);
  }));
  const cases=[
    ['legacy public scanner photo with verified owner', 'food-photos', 'submissions/'+a+'/1796227200000_front.jpg', a],
    ['private scanner photo with verified owner', 'package-recovery-private', a+'/01234567-89ab-4def-8123-456789abcdef-front.jpg', a],
    ['legacy ownerless scanner photo', 'food-photos', 'submissions/'+a+'/1796227200000_label.jpg', null],
    ['private ownerless scanner photo', 'package-recovery-private', a+'/01234567-89ab-4def-8123-456789abcdef-label.jpg', null],
  ];
  for (const [label,bucket,name,owner] of cases) {
    await t.test(label, async ()=>{
      await fixture.exec('begin');
      try{
        await query('insert into auth.users(id) values ($1),($2)',[a,b]);
        await query('insert into public.users(id,is_admin) values ($1,false),($2,false)',[a,b]);
        await query('insert into storage.objects(bucket_id,name,owner_id) values ($1,$2,$3),($1,$4,$5)',
          [bucket,name,owner,name.replace(a,b),b]);
        const request=await scalar('select public.account_erasure_request_v1($1)',[a]);
        const [before]=await query('select * from public.account_erasure_claim_v1($1::uuid[])',[[a]]);
        await scalar("select public.account_erasure_finish_v1($1,$2,'locked',null)",[request,before.lease_id]);
        await query("update macrogoal_erasure_private.requests set locked_at=now()-interval '4 hours',next_attempt=now()-interval '1 second' where id=$1",[request]);
        const [after]=await query('select * from public.account_erasure_claim_v1($1::uuid[])',[[a]]);
        assert.deepEqual(await query('select * from public.account_erasure_objects_v1($1,$2)',[request,after.lease_id]),[{bucket,name}],
          'Worker inventory should include the target photo and never the control photo');
      }finally{await fixture.exec('rollback');}
    });
  }
});
