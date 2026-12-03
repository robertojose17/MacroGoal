import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(process.env.PGLITE_MODULE
  ? pathToFileURL(process.env.PGLITE_MODULE).href : '@electric-sql/pglite');
const load = name => readFile(new URL(
  '../supabase/proposed/goal-save-conflict/'+name+'.sql', import.meta.url), 'utf8');

test('goal save changes only named business errors and preserves ownership, rollback and response contracts', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const row = async (s,p=[]) => (await db.query(s,p)).rows[0];
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema macrogoal_goal_write_private;
    grant usage on schema macrogoal_goal_write_private to authenticated,service_role;
    create table public.fixture_goals(owner uuid primary key, version timestamptz, kcal int, request_id uuid);
    create function macrogoal_goal_write_private.replace_nutrition_goal(
      expected_goal uuid, expected_time timestamptz, request uuid, goal jsonb,
      profile jsonb, owner_id uuid, expected_profile timestamptz, operation text
    ) returns jsonb language plpgsql security definer set search_path to pg_catalog,pg_temp as $$
    declare original public.fixture_goals;
    begin
      if owner_id is distinct from current_setting('fixture.owner',true)::uuid then
        raise exception using errcode='42501',message='account_changed';
      end if;
      select * into strict original from public.fixture_goals where owner=owner_id for update;
      if original.request_id = request then return to_jsonb(original); end if;
      update public.fixture_goals set kcal=(goal->>'kcal')::int,request_id=request where owner=owner_id;
      if expected_profile is distinct from original.version then
        raise exception using errcode='40001',message='profile_changed_review_again';
      end if;
      if operation='goal_conflict' then
        raise exception using errcode='40001',message='goal_changed_review_again';
      end if;
      if operation='active_conflict' then
        raise exception using errcode='40001',message='active_goal_conflict';
      end if;
      if operation='serialization' then
        raise exception using errcode='40001',message='cannot serialize access due to concurrent update';
      end if;
      select * into strict original from public.fixture_goals where owner=owner_id;
      return to_jsonb(original);
    end $$;
    revoke all on function macrogoal_goal_write_private.replace_nutrition_goal(uuid,timestamptz,uuid,jsonb,jsonb,uuid,timestamptz,text) from public;
    grant execute on function macrogoal_goal_write_private.replace_nutrition_goal(uuid,timestamptz,uuid,jsonb,jsonb,uuid,timestamptz,text) to authenticated,service_role;
  `);
  const sig='public.save_accepted_nutrition_goal_v1(uuid,timestamptz,uuid,jsonb,jsonb,uuid,timestamptz,text)';
  await db.exec(await load('rollback'));
  await db.exec('revoke all on function '+sig+' from public,anon; grant execute on function '+sig+' to authenticated,service_role;');
  const metadata = () => row('select oid::text, proacl::text,prosecdef,proconfig from pg_proc where oid=$1::regprocedure',[sig]);
  const before = await metadata();
  await db.exec(await load('forward'));
  assert.deepEqual(await metadata(),before,'same OID, grants and invoker/search-path properties');
  const a='00000000-0000-4000-8000-000000000001', b='00000000-0000-4000-8000-000000000002';
  const request='00000000-0000-4000-8000-000000000003';
  const time='2026-12-02T10:00:00Z', old='2026-12-01T10:00:00Z';
  await db.query('insert into fixture_goals values ($1,$3,2000,null),($2,$3,2100,null)',[a,b,time]);
  await db.query("select set_config('fixture.owner',$1,false)",[a]);
  const invoke = (actor,version,operation='manual_goal') => row(
    'select public.save_accepted_nutrition_goal_v1(null,null,$1,$2,$3,$4,$5,$6) as result',
    [request,{kcal:2200},{},actor,version,operation]);
  await db.exec('set role anon');
  await assert.rejects(invoke(a,time),{code:'42501'});
  await db.exec('set role authenticated');
  for(const [version,kind,message] of [
    [old,'manual_goal','profile_changed_review_again'],
    [time,'goal_conflict','goal_changed_review_again'],
    [time,'active_conflict','active_goal_conflict'],
  ]) {
    await assert.rejects(invoke(a,version,kind), e => {
      assert.equal(e.code,'PGRST');
      assert.deepEqual(JSON.parse(e.message),{code:'40001',message,details:null,hint:null});
      assert.deepEqual(JSON.parse(e.detail),{status:409,headers:{}});
      return true;
    });
  }
  await assert.rejects(invoke(a,time,'serialization'),{code:'40001',message:/cannot serialize/});
  await assert.rejects(invoke(b,time),{code:'42501',message:'account_changed'});
  await db.exec('reset role');
  assert.deepEqual((await db.query('select kcal,request_id from fixture_goals order by owner')).rows,
    [{kcal:2000,request_id:null},{kcal:2100,request_id:null}]);
  await db.exec('set role authenticated');
  const saved=await invoke(a,time);
  assert.equal(saved.result.kcal,2200);
  assert.deepEqual(await invoke(a,time),saved);
  await db.exec('reset role');
  assert.equal((await row('select kcal from fixture_goals where owner=$1',[b])).kcal,2100);
  await db.exec(await load('rollback'));
  assert.deepEqual(await metadata(),before);
});
