const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const owner = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const goal = '20000000-0000-4000-8000-000000000001';
const otherGoal = '20000000-0000-4000-8000-000000000002';
const pastGoal = '20000000-0000-4000-8000-000000000003';
const stamp = '2026-11-27T12:00:00Z';
const oldAdjustment = '2026-11-20T12:00:00Z';
const fixture = `
CREATE ROLE anon; CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT nullif(current_setting(''test.uid'', true), '''')::uuid';
GRANT USAGE ON SCHEMA auth TO authenticated;
CREATE TABLE public.users (id uuid PRIMARY KEY, updated_at timestamptz, current_weight numeric, goal_weight numeric, journey_start_weight numeric, journey_start_date date, timezone text);
CREATE TABLE public.goals (id uuid PRIMARY KEY, user_id uuid, updated_at timestamptz, target_weight numeric, goal_type text, is_active bool, daily_calories int, protein_g int, carbs_g int, fats_g int, base_daily_calories int, last_adaptive_update timestamptz);
CREATE TABLE public.check_ins (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, weight numeric, date date, created_at timestamptz, updated_at timestamptz);
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.check_ins ENABLE ROW LEVEL SECURITY;
CREATE POLICY check_in_own ON public.check_ins FOR SELECT TO authenticated USING (user_id=auth.uid());
GRANT SELECT ON public.check_ins TO authenticated;
CREATE POLICY user_own ON public.users TO authenticated USING (id=auth.uid());
CREATE POLICY goal_own ON public.goals TO authenticated USING (user_id=auth.uid());
GRANT SELECT, UPDATE ON public.users, public.goals TO authenticated;
CREATE FUNCTION public.touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END $$;
CREATE TRIGGER touch_user BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.touch();
CREATE TRIGGER touch_goals BEFORE UPDATE ON public.goals FOR EACH ROW EXECUTE FUNCTION public.touch();
INSERT INTO public.users VALUES ('${owner}','${stamp}',80,70,90,'2026-01-01','America/New_York'), ('${other}','${stamp}',100,90,105,'2026-01-02','America/New_York');
INSERT INTO public.goals VALUES ('${goal}','${owner}','${stamp}',70,'lose',true,1850,155,160,65,2050,'${oldAdjustment}'),
  ('${otherGoal}','${other}','${stamp}',90,'lose',true,1900,150,170,61,2000,'${oldAdjustment}'),
  ('${pastGoal}','${owner}','${stamp}',75,'lose',false,2010,145,150,67,2110,'${oldAdjustment}');
INSERT INTO public.check_ins (user_id,weight,date) VALUES ('${owner}',78,current_date-2);
`;
const sql = fs.readFileSync(process.env.GOAL_WEIGHT_SQL || 'supabase/migrations/20261128142015_save_profile_goal_weight.sql','utf8');
let db;
const role = async (id = owner, r = 'authenticated') => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('test.uid',$1,false)",[id || '']);
  await db.exec('SET ROLE ' + r);
};
const call = (w, u = owner, g = goal, a = stamp, b = stamp) => db.query('SELECT public.save_profile_goal_weight_v1($1,$2,$3,$4,$5) AS saved',[u,a,g,b,w]);
test('target is atomic, idempotent, authorization-scoped and does not reset the plan', async () => {
  db = new PGlite();
  try {
    await db.exec(fixture);
    await db.exec(sql);
    await db.exec(`
      CREATE FUNCTION public.reject_fixture_weight() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.goal_weight=68 THEN RAISE EXCEPTION 'fixture mirror rejected'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_fixture_weight BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.reject_fixture_weight();
    `);
    await role(null, 'anon');
    await assert.rejects(call(69), /permission denied/);
    await role(other);
    await assert.rejects(call(69), /account_changed/);
    await role();
    await assert.rejects(call(69, owner, otherGoal), /goal_changed/);
    await assert.rejects(call(69, owner, goal, '2026-11-01'), /goal_or_profile_changed/);
    await assert.rejects(call(81), /goal_direction_review_required/);
    await assert.rejects(call('NaN'), /invalid_goal_weight/);
    await assert.rejects(call(68), /fixture mirror rejected/);
    assert.deepEqual((await db.query('SELECT target_weight FROM goals WHERE is_active')).rows,[{target_weight:'70'}]);
    const immutable = (await db.query('SELECT to_jsonb(goals) AS goal FROM goals WHERE is_active')).rows[0];
    assert.equal((await call(70)).rows[0].saved,true);
    const synced = (await db.query('SELECT u.updated_at AS u, g.updated_at AS g FROM users u JOIN goals g ON g.user_id=u.id AND g.is_active')).rows[0];
    assert.equal((await call(76, owner, goal, synced.u, synced.g)).rows[0].saved,true);
    const captured = (await db.query('SELECT u.updated_at AS u, g.updated_at AS g FROM users u JOIN goals g ON g.user_id=u.id AND g.is_active')).rows[0];
    assert.equal((await call(76)).rows[0].saved, true);
    assert.deepEqual((await db.query('SELECT u.updated_at AS u, g.updated_at AS g FROM users u JOIN goals g ON g.user_id=u.id AND g.is_active')).rows[0],captured);
    assert.deepEqual((await db.query('SELECT to_jsonb(goals) AS goal FROM goals WHERE is_active')).rows[0],immutable);
    // Use exactly the live chain guard's binding as a SQL assertion.
    const unchanged = await db.query('SELECT to_jsonb(goals) IS NOT DISTINCT FROM $1::jsonb AS matches_receipt FROM goals WHERE is_active',[JSON.stringify(immutable.goal)]);
    assert.equal(unchanged.rows[0].matches_receipt,true);
    await db.exec('RESET ROLE');
    const actual = (await db.query(`SELECT g.id,g.daily_calories,g.protein_g,g.carbs_g,g.fats_g,g.base_daily_calories,g.last_adaptive_update::text AS adaptive,
      g.target_weight,u.goal_weight,u.current_weight,u.journey_start_weight,u.journey_start_date::text AS start_date,
      (SELECT weight FROM check_ins LIMIT 1) AS check_in,
      (SELECT target_weight FROM goals WHERE id='${pastGoal}') AS past_target,
      (SELECT goal_weight FROM users WHERE id='${other}') AS other_target
      FROM users u JOIN goals g ON g.user_id=u.id AND g.is_active WHERE u.id='${owner}'`)).rows[0];
    assert.deepEqual(actual,{id:goal,daily_calories:1850,protein_g:155,carbs_g:160,fats_g:65,base_daily_calories:2050,adaptive:'2026-11-20 12:00:00+00',target_weight:'70',goal_weight:'76',current_weight:'80',journey_start_weight:'90',start_date:'2026-01-01',check_in:'78',past_target:'75',other_target:'90'});
    // Correcting the starting weight affects only its own profile column.
    await role();
    await db.query('UPDATE users SET journey_start_weight=92 WHERE id=$1',[owner]);
    const u = (await db.query('SELECT current_weight, goal_weight, journey_start_weight, journey_start_date::text AS start_date FROM users')).rows[0];
    assert.deepEqual(u,{current_weight:'80',goal_weight:'76',journey_start_weight:'92',start_date:'2026-01-01'});
  } finally { await db.close(); }
});

test('latest valid owned Dashboard measurement governs target direction for both goal types', async () => {
  db = new PGlite();
  try {
    await db.exec(fixture);
    await db.exec(sql);
    await db.exec(`
      UPDATE users SET timezone='not-a-timezone' WHERE id='${owner}';
      INSERT INTO check_ins(user_id,weight,date,created_at,updated_at) VALUES
      ('${owner}',76,current_date-1,now()-interval '1 day',now()-interval '1 day'),
      ('${owner}',82,current_date-1,now()-interval '2 days',now()-interval '2 days'),
      ('${owner}',200,current_date-5,now(),now()),
      ('${owner}',300,current_date+1,now(),now()),
      ('${owner}','NaN',current_date-1,now(),now()),
      ('${other}',400,current_date,now(),now());
    `);
    const directionCall = async w => {
      const {u,g} = (await db.query('SELECT u.updated_at::text AS u, g.updated_at::text AS g FROM users u JOIN goals g ON g.user_id=u.id AND g.is_active')).rows[0];
      return call(w,owner,goal,u,g);
    };
    await role();
    await assert.rejects(directionCall(79), /goal_direction_review_required/);
    await db.exec('RESET ROLE');
    await db.exec(`UPDATE users SET current_weight=75 WHERE id='${owner}';`);
    await role();
    assert.equal((await directionCall(75.5)).rows[0].saved,true);
    await db.exec('RESET ROLE');
    await db.exec(`UPDATE goals SET goal_type='gain' WHERE id='${goal}';`);
    await role();
    await assert.rejects(directionCall(75.6), /goal_direction_review_required/);
    await db.exec('RESET ROLE');
    await db.exec(`UPDATE users SET current_weight=82 WHERE id='${owner}';`);
    await role();
    assert.equal((await directionCall(79)).rows[0].saved,true);
    await db.exec('RESET ROLE');
    await db.exec(`DELETE FROM check_ins WHERE user_id='${owner}';`);
    await role();
    await assert.rejects(directionCall(80), /goal_direction_review_required/);
    assert.equal((await directionCall(83)).rows[0].saved,true);
  } finally { await db.close(); }
});

test('an existing verified two-adjustment chain still verifies after the exact destination write', async () => {
  const chainFixture = JSON.parse(fs.readFileSync('tests/rules14-two-chain-fixture.json','utf8'));
  const {verifyRules14AcceptanceChain} = await import('../release-candidates/tdee-adaptive-review/rules14AcceptanceChain.ts');
  const source = chainFixture.source, accepted = source.currentGoal;
  const local = new PGlite();
  try {
    await local.exec(fixture);
    await local.exec(sql);
    const before = await verifyRules14AcceptanceChain(source,chainFixture.now);
    assert.equal(before.acceptedCount,2);
    await local.query('INSERT INTO users VALUES ($1,$2,80,70,90,$3,$4)',[source.ownerId,stamp,source.currentJourneyStartDate,'UTC']);
    await local.exec('ALTER TABLE goals ADD COLUMN created_at timestamptz, ADD COLUMN fiber_g int, ADD COLUMN macro_preset text, ADD COLUMN loss_rate_lbs_per_week numeric');
    await local.query('INSERT INTO goals (id,user_id,updated_at,created_at,target_weight,goal_type,is_active,daily_calories,protein_g,carbs_g,fats_g,fiber_g,macro_preset,loss_rate_lbs_per_week,base_daily_calories,last_adaptive_update) VALUES ($1,$2,$3,$4,NULL,$5,true,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
      [accepted.id,source.ownerId,accepted.updated_at,accepted.created_at,accepted.goal_type,accepted.daily_calories,accepted.protein_g,accepted.carbs_g,accepted.fats_g,accepted.fiber_g,accepted.macro_preset,accepted.loss_rate_lbs_per_week,accepted.base_daily_calories,accepted.last_adaptive_update]);
    const readPlan = async () => (await local.query("SELECT jsonb_strip_nulls(to_jsonb(g) || jsonb_build_object('updated_at',to_char(updated_at at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'),'created_at',to_char(created_at at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'),'last_adaptive_update',to_char(last_adaptive_update at time zone 'UTC','YYYY-MM-DD'))) AS plan FROM goals g WHERE g.id=$1",[accepted.id])).rows[0].plan;
    assert.deepEqual(await readPlan(),accepted);
    await local.query("SELECT set_config('test.uid',$1,false)",[source.ownerId]);
    await local.exec('SET ROLE authenticated');
    const changed = await local.query('SELECT public.save_profile_goal_weight_v1($1,$2,$3,$4,$5) AS saved',[source.ownerId,stamp,accepted.id,accepted.updated_at,76]);
    assert.equal(changed.rows[0].saved,true);
    const verified = await verifyRules14AcceptanceChain({...source,currentGoal:await readPlan()},chainFixture.now);
    assert.deepEqual(verified,before);
    assert.equal((await local.query('SELECT goal_weight FROM users')).rows[0].goal_weight,'76');
  } finally { await local.close(); }
});
