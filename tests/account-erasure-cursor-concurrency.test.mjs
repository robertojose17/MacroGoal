import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomBytes, randomInt } from 'node:crypto';

const exec = promisify(execFile);
const bin = process.env.LOCAL_PG_BIN, clientPath = process.env.LOCAL_PG_CLIENT;
const cursorSchemas = ['tdee_scheduler_private','tdee_automatic_private'];
const previous = '00000000-0000-4000-8000-000000000001';
const erased = '00000000-0000-4000-8000-000000000002';
const next = '00000000-0000-4000-8000-000000000003';

test('erasure serializes safely against TDEE, billing, and scanner promotion in both orders on local PostgreSQL', {
  skip: !bin || !clientPath,
}, async t => {
  const pg = await import(pathToFileURL(clientPath).href);
  const Client = pg.Client ?? pg.default.Client;
  // Self-contained cluster restricted to loopback and a fresh password. Never accept a server DSN.
  const dir = await mkdtemp('/tmp/mg-erasure-race-');
  const data = path.join(dir,'data');
  const run = (name,args) => exec(path.join(bin,name),args,{timeout:10000});
  const port = randomInt(20000, 55000), password = randomBytes(24).toString('hex');
  const pwfile = path.join(dir,'password.txt');
  let started = false;
  t.after(async () => {
    if (started) await run('pg_ctl',['-D',data,'-w','-m','fast','stop']);
    await rm(dir,{recursive:true,force:true});
  });
  await writeFile(pwfile,password+'\n',{mode:0o600});
  await run('initdb',['-D',data,'-A','scram-sha-256','--pwfile',pwfile,'-U','fixture','--no-locale']);
  await run('pg_ctl',['-D',data,'-l',path.join(dir,'server.log'),'-o',
    `-c listen_addresses=127.0.0.1 -c unix_socket_directories='' -p ${port}`,'-w','start']);
  started = true;
  const sql = await readFile(new URL('../supabase/proposed/account-erasure-v1.sql',import.meta.url),'utf8');
  const c = await Promise.all(['selector','erasure','observer'].map(async application_name => {
    const connection = new Client({host:'127.0.0.1',port,database:'postgres',user:'fixture',password,ssl:false,application_name,
      connectionTimeoutMillis:3000,statement_timeout:8000});
    await connection.connect();
    return connection;
  }));
  const [selector,erasure,observer] = c;
  // Close sessions even on assertion failure.
  try {
    await observer.query(`
      create table public.users(id uuid primary key);
      create schema macrogoal_observed_private;
      create table macrogoal_observed_private.settings(user_id uuid primary key, enabled boolean not null);
      ${cursorSchemas.map(schema=>`create schema ${schema};create table ${schema}.selector_cursor
        (singleton boolean primary key,after_owner uuid,revision bigint not null);`).join('')}
    `);
    await observer.query('insert into users values($1),($2)',[previous,next]);
    await observer.query('insert into macrogoal_observed_private.settings values($1,true),($2,true)',[previous,next]);
    const pid = (await erasure.query('select pg_backend_pid() pid')).rows[0].pid;
    for (const schema of cursorSchemas) {
      const table = `${schema}.selector_cursor`;
      const statement = sql.split(`update ${table}`)[1]?.split(';')[0];
      assert.ok(statement);
      const update = `update ${table}${statement.replace(/([<=])a\b/g,(_,operator)=>operator+'$1')}`;
      await observer.query(`insert into ${table} values(true,$1,5)`,[erased]);
      await selector.query('begin');
      await selector.query(`select after_owner from ${table} where singleton for update nowait`);
      await selector.query(`update ${table} set after_owner=$1, revision=revision+1 where singleton`,[next]);
      const awaitingUpdate = erasure.query(update,[erased]).then(result=>({result}),error=>({error}));
      let waiting = false;
      for (let i=0;i<100;i++) {
        const {rows:[row]}=await observer.query('select wait_event_type from pg_stat_activity where pid=$1',[pid]);
        if(row.wait_event_type==='Lock'){ waiting=true;break; }
        await sleep(20);
      }
      assert.equal(waiting,true,'The competing UPDATE reached the real database row lock');
      await selector.query('commit');
      const settled = await awaitingUpdate;
      assert.ifError(settled.error);
      assert.equal(settled.result.rowCount,0,'A cursor already advanced to another owner is not overwritten');
      assert.deepEqual((await observer.query(`select after_owner,revision::int from ${table}`)).rows,[{after_owner:next,revision:6}]);

      await observer.query(`update ${table} set after_owner=$1 where singleton`,[erased]);
      await erasure.query('begin');
      assert.equal((await erasure.query(update,[erased])).rowCount,1);
      // Same NOWAIT row acquisition as both deployed selectors. They return "busy".
      await assert.rejects(selector.query(`select after_owner from ${table} where singleton for update nowait`),
        {code:'55P03'});
      await erasure.query('commit');
      assert.deepEqual((await observer.query(`select after_owner,revision::int from ${table}`)).rows,[{after_owner:previous,revision:7}]);
      assert.equal((await selector.query(`select id from users u,${table} c
        where u.id>c.after_owner order by id limit 1`)).rows[0].id,next);
    }
    // Isolated metadata/transactions only. Exercise the real trigger and request.
    await observer.query(`
      create role anon;create role authenticated;create role service_role;
      create schema auth;create schema extensions;create extension pgcrypto with schema extensions;
      create table auth.users(id uuid primary key,is_anonymous boolean default false);
      alter table public.users add user_type text, add updated_at timestamptz;
      create schema storage;
      create table storage.objects(bucket_id text,name text,owner_id text,owner uuid,is_versioned boolean,archived_at timestamptz);
      create table public.food_items(image_url text);
      create table public.food_submissions(submitted_by_user_id uuid,status text,food_item_id uuid,photo_front_url text,photo_label_url text,extracted_data jsonb);
      create table public.revenuecat_events(user_id uuid,app_user_id text,original_app_user_id text,raw_event jsonb,event_data jsonb);
      create table public.subscriptions(user_id text primary key,revenuecat_app_user_id text,revenuecat_original_app_user_id text,status text);
    `);
    await t.test('busy billing writer aborts the atomic install; a quiet retry preserves normal writes', async () => {
      assert.match(sql, /begin;[\s\S]*?set local lock_timeout = '750ms';/);
      assert.match(sql, /begin;[\s\S]*?set local statement_timeout = '5s';/);
      const insertNormal = client => client.query(
        'insert into public.revenuecat_events(app_user_id) values($1)', [next]);
      const installed = async () => (await observer.query(`
        select to_regnamespace('macrogoal_erasure_private') is not null as installed,
          (select count(*)::int from pg_trigger where tgname like 'account_erasure_%') as triggers,
          (select count(*)::int from pg_policies where policyname like 'account_erasure_%') as policies
      `)).rows[0];
      await observer.query(`
        create function auth.uid() returns uuid language sql stable as
          $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
        grant usage on schema storage,auth to authenticated;
        grant select,insert,update on storage.objects to authenticated;
        alter table storage.objects enable row level security;
        create policy fixture_owner on storage.objects for all to authenticated
          using (owner_id=(select auth.uid())::text) with check (owner_id=(select auth.uid())::text);
      `);
      await selector.query('begin');
      try {
        assert.equal((await insertNormal(selector)).rowCount, 1);
        await assert.rejects(erasure.query(sql), {code:'55P03'});
        await erasure.query('rollback');
        assert.deepEqual(await installed(), {installed:false,triggers:0,policies:0});
        assert.equal((await insertNormal(selector)).rowCount, 1);
      } finally {
        await selector.query('commit');
      }
      await erasure.query(sql);
      assert.deepEqual(await installed(), {installed:true,triggers:4,policies:4});
      assert.equal((await insertNormal(selector)).rowCount, 1);
      assert.equal((await selector.query(
        "insert into subscriptions(user_id,status) values($1,'active')",[next])).rowCount, 1);
      assert.equal((await selector.query(
        "update subscriptions set status='active' where user_id=$1",[next])).rowCount, 1);
      assert.equal((await selector.query("insert into food_items values(null)")).rowCount,1);
      await selector.query('begin');
      try {
        await selector.query('set local role authenticated');
        await selector.query("select set_config('fixture.actor',$1,true)",[next]);
        for (const [bucket,objectKey] of [
          ['check-in-photos',next+'/fixture.jpg'],
          ['food-photos','submissions/'+next+'/1796227200000_front.jpg'],
          ['package-recovery-private',next+'/00000000-0000-4000-8000-000000000010-label.jpg'],
        ]) {
          assert.equal((await selector.query(
            'insert into storage.objects(bucket_id,name,owner_id) values($1,$2,$3)',[bucket,objectKey,next])).rowCount,1);
          assert.equal((await selector.query(
            'update storage.objects set is_versioned=false where bucket_id=$1 and name=$2',[bucket,objectKey])).rowCount,1);
        }
      } finally {
        await selector.query('rollback');
      }
      await observer.query('delete from revenuecat_events; delete from subscriptions; delete from food_items');
    });
    // Unit-isolate the lock race; the full eligibility scope runs in the DB fixture.
    await observer.query("create or replace function macrogoal_erasure_private.assert_supported_scope(a uuid) returns boolean language sql security definer set search_path='' as 'select true'");
    await observer.query('insert into auth.users(id) values($1),($2),($3)',[erased,previous,next]);
    await t.test('database independently blocks all but the one explicit QA actor',async () => {
      await observer.query('begin');
      try {
        const request = id => observer.query('select public.account_erasure_request_v1($1) as id',[id]);
        const expectRejected = async (run, expected) => {
          await observer.query('savepoint expected_rejection');
          await assert.rejects(run(),expected);
          await observer.query('rollback to savepoint expected_rejection');
          await observer.query('release savepoint expected_rejection');
        };
        const claim = list => observer.query('select * from public.account_erasure_claim_v1($1::uuid[])',[list]);
        const scope = 'insert into macrogoal_erasure_private.rollout(mode,qa_user_id) values(\'qa\',$1)';
        await expectRejected(() => request(erased),/not enabled/);
        assert.equal((await claim([erased])).rowCount,0);
        await observer.query(scope,[erased]);
        await expectRejected(() => observer.query(scope,[next]),{code:'23505'});
        await expectRejected(() => request(next),/not enabled/);
        await observer.query('set local role service_role');
        await expectRejected(() => observer.query(scope,[next]),{code:'42501'});
        await observer.query('reset role');

        // Verify claim and worker targeting independently of app intake.
        const old = (await observer.query(`
          insert into macrogoal_erasure_private.requests(user_id,lease_id,leased_until,next_attempt)
          values($1,gen_random_uuid(),clock_timestamp()+interval '10 minutes',clock_timestamp()-interval '1 hour')
          returning id,lease_id
        `,[next])).rows[0];
        await expectRejected(() => observer.query(
          'select public.account_erasure_guard_v1($1,$2)',[old.id,old.lease_id]),{code:'P0002'});
        await observer.query('update macrogoal_erasure_private.requests set lease_id=null,leased_until=null where id=$1',[old.id]);
        const {rows:[queued]}=await request(erased);
        for (const list of [null,[],[erased,next],[next]]) assert.equal((await claim(list)).rowCount,0);
        const {rows:[job]}=await claim([erased]);
        assert.equal(job.request_id,queued.id);
        assert.equal(job.user_id,erased);
        assert.equal((await observer.query(
          'select public.account_erasure_guard_v1($1,$2) as ok',[job.request_id,job.lease_id])).rows[0].ok,true);
        assert.equal((await observer.query(
          'select lease_id from macrogoal_erasure_private.requests where id=$1',[old.id])).rows[0].lease_id,null);
      } finally {
        await observer.query('rollback');
      }
    });
    await t.test('release mode accepts separate authenticated owners without a QA allowlist',async () => {
      await observer.query('begin');
      try {
        await observer.query("insert into macrogoal_erasure_private.rollout(mode) values('live')");
        await observer.query('set local role service_role');
        const request = async id => (await observer.query(
          'select public.account_erasure_request_v1($1) as id',[id])).rows[0].id;
        const a = await request(erased), b = await request(next);
        assert.notEqual(a,b);
        assert.equal(await request(erased),a,'replay is idempotent for this owner');
        const claim = async () => (await observer.query(
          'select * from public.account_erasure_claim_v1(null)')).rows[0];
        const first=await claim(),second=await claim();
        assert.deepEqual(new Set([first.user_id,second.user_id]),new Set([erased,next]));
        assert.deepEqual(new Set([first.request_id,second.request_id]),new Set([a,b]));
        assert.equal(await claim(),undefined);
        for(const job of [first,second]) assert.equal((await observer.query(
          'select public.account_erasure_guard_v1($1,$2) as ok',[job.request_id,job.lease_id])).rows[0].ok,true);
      } finally {
        await observer.query('rollback');
      }
    });
    await observer.query("insert into macrogoal_erasure_private.rollout(mode) values('live')");

    const delayed = id => ({event:{id:'fixture-'+id,type:'RENEWAL',app_user_id:id}});
    const insert = (client,id) => client.query(
      'insert into public.revenuecat_events(app_user_id,raw_event,event_data) values($1,$2,$2)',[id,delayed(id)]);
    const actuallyWaiting = async connection => {
      const [{pid}] = (await connection.query('select pg_backend_pid() pid')).rows;
      return async () => {
        for (let i=0;i<100;i++) {
          const {rows:[row]} = await observer.query('select wait_event_type from pg_stat_activity where pid=$1',[pid]);
          if (row.wait_event_type==='Lock') return true;
          await sleep(20);
        }
        return false;
      };
    };
    const erasureWaiting = await actuallyWaiting(erasure);
    const billingWaiting = await actuallyWaiting(selector);
    await erasure.query('begin');
    await erasure.query('select public.account_erasure_request_v1($1)',[erased]);
    const lateWrite = insert(selector,erased).then(result=>({result}),error=>({error}));
    assert.equal(await billingWaiting(),true);
    await erasure.query('commit');
    const late = await lateWrite;
    assert.ifError(late.error);
    assert.equal(late.result.rowCount,0,'late webhook loses the race and writes no personal row');

    await selector.query('begin');
    assert.equal((await insert(selector,previous)).rowCount,1);
    const requested = erasure.query('select public.account_erasure_request_v1($1)',[previous])
      .then(result=>({result}),error=>({error}));
    assert.equal(await erasureWaiting(),true);
    await selector.query('commit');
    assert.ifError((await requested).error);
    await observer.query('select macrogoal_erasure_private.billing_clean($1)',[previous]);
    assert.deepEqual((await observer.query('select app_user_id,raw_event,event_data from public.revenuecat_events')).rows,[
      {app_user_id:null,raw_event:{},event_data:{}},
    ]);
    assert.equal((await insert(selector,next)).rowCount,1,'unrelated live events still write normally');

    // Replace only the unrelated eligibility checks; run the real media guard.
    await observer.query("create or replace function macrogoal_erasure_private.assert_supported_scope(a uuid) returns boolean language plpgsql as $$ begin if not macrogoal_erasure_private.scanner_storage_scope(a) then raise exception 'shared media'; end if; return true; end $$");
    const photo = id => 'submissions/'+id+'/1796227200000_front.jpg';
    const publish = (client,id) => client.query('insert into food_items values($1)',[
      'https://example.invalid/storage/v1/object/public/food-photos/'+photo(id),
    ]);
    const mediaTarget='00000000-0000-4000-8000-000000000004';
    await observer.query('insert into auth.users(id) values($1)',[mediaTarget]);
    await observer.query("insert into storage.objects(bucket_id,name,owner_id) values('food-photos',$1,$2),('food-photos',$3,$4)",
      [photo(next),next,photo(mediaTarget),mediaTarget]);
    await selector.query('begin');
    await publish(selector,next);
    const waitsForShare = erasure.query('select public.account_erasure_request_v1($1)',[next])
      .then(result=>({result}),error=>({error}));
    assert.equal(await erasureWaiting(),true);
    await selector.query('commit');
    assert.match((await waitsForShare).error?.message || '',/shared media/);
    assert.equal((await observer.query('select count(*)::int as n from food_items')).rows[0].n,1);

    await erasure.query('begin');
    await erasure.query('select public.account_erasure_request_v1($1)',[mediaTarget]);
    const waitsForErase=publish(selector,mediaTarget).then(result=>({result}),error=>({error}));
    assert.equal(await billingWaiting(),true);
    await erasure.query('commit');
    assert.match((await waitsForErase).error?.message || '',/no longer available/);
    assert.equal((await observer.query('select count(*)::int as n from food_items')).rows[0].n,1);

  } finally {
    await Promise.allSettled(c.map(async connection=>{ await connection.query('rollback'); await connection.end(); }));
  }
});
