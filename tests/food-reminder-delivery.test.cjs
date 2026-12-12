const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const {
  buildFoodReminderPayload, hasValidCronSecret, runFoodReminderDispatch, sendFoodReminder,
} = require("../supabase/functions/dispatch-food-reminders/dispatch.ts");

const row = {
  recipient_owner: "00000000-0000-4000-8000-000000000001",
  local_date: "2026-12-10",
  dispatch_id: "10000000-0000-4000-8000-000000000001",
  expires_at: "2026-12-10T10:03:00Z",
  preferred_language: "es",
};

test("cron requires an independent matching secret", async () => {
  const s = "x".repeat(48);
  assert.equal(await hasValidCronSecret(s, s), true);
  assert.equal(await hasValidCronSecret(s, null), false);
  assert.equal(await hasValidCronSecret(s, "x".repeat(47) + "y"), false);
  assert.equal(await hasValidCronSecret("short", "short"), false);
  assert.equal(await hasValidCronSecret(undefined, s), false);
});

test("push is account scoped, localized, deduped and contains no meal details", async () => {
  const now = Date.parse("2026-12-10T10:00:00Z");
  const payload = buildFoodReminderPayload("test-provider-app", row, now);
  assert.deepEqual(payload.include_aliases, { external_id: [row.recipient_owner] });
  assert.equal(payload.target_channel, "push");
  assert.equal(payload.isAnyWeb, false);
  assert.deepEqual(payload.data, {
    route: "food-reminder", localDate: row.local_date, recipientOwner: row.recipient_owner,
  });
  assert.equal(payload.idempotency_key, row.dispatch_id);
  assert.equal(payload.ttl, 180);
  assert.match(payload.contents.en, /registrar/);
  assert.equal(payload.contents.en, payload.contents.es);
  assert.equal(buildFoodReminderPayload("test", row, now + 180000), null);
  assert.equal(buildFoodReminderPayload("test", { ...row, local_date: "" }, now), null);

  const clock = () => now;
  const intercept = async (url, options) => {
    assert.equal(url, "https://api.onesignal.com/notifications");
    assert.equal(options.headers.Authorization, "Key test-api-key");
    assert.deepEqual(JSON.parse(options.body), payload);
    return Response.json({ id: "accepted-id" });
  };
  assert.equal(await sendFoodReminder(row, "test-provider-app", "test-api-key", intercept, clock), "accepted");
  assert.equal(await sendFoodReminder(row, "test", "test", async () => Response.json({ id: "" }), clock), "no_subscription");
  assert.equal(await sendFoodReminder(row, "test", "test", async () => Response.json({}, { status: 429 }), clock), "failed");
  assert.equal(await sendFoodReminder(row, "test", "test", async () => { throw Error("timeout"); }, clock), "failed");
});

test("dispatch rechecks before send and fails closed for DB errors", async () => {
  const rows = [row, { ...row, dispatch_id: "disabled" }, { ...row, dispatch_id: "unavailable" }];
  const writes = [];
  let sent = 0;
  const result = await runFoodReminderDispatch({
    claim: async () => rows,
    canSend: async (r) => {
      if (r.dispatch_id === "unavailable") throw Error("lookup");
      return r.dispatch_id !== "disabled";
    },
    send: async () => { sent++; return "accepted"; },
    finish: async (r, status) => { writes.push([r.dispatch_id, status]); },
  });
  assert.equal(sent, 1);
  assert.deepEqual(result, {
    claimed: 3, accepted: 1, no_subscription: 0, skipped: 1, failed: 1, result_write_failed: 0,
  });
  assert.deepEqual(new Set(writes.map(([, status]) => status)), new Set(["accepted","skipped","failed"]));
});

const pglite = process.env.FOOD_REMINDER_PGLITE_MODULE;
test("Postgres fixture: preferences isolation, local clock, confirmed food and at-most-once delivery", {
  skip: !pglite ? "Set FOOD_REMINDER_PGLITE_MODULE to the installed PGlite module entry point" : false,
}, async () => {
  const { PGlite } = await import(pathToFileURL(resolve(pglite)).href);
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('test.user_id',true),'')::uuid; $$;
      grant usage on schema auth to authenticated;
      create table public.users(id uuid primary key references auth.users(id), preferred_language text);
      create table public.meals(id uuid primary key, user_id uuid not null, date date not null);
      create table public.meal_items(id uuid primary key default gen_random_uuid(),
        meal_id uuid not null references public.meals(id), is_scheduled boolean not null default false);
      grant select on public.users, public.meals, public.meal_items to service_role;
    `);
    await db.exec(readFileSync(resolve(__dirname, "../supabase/migrations/20261210004000_food_reminder_delivery.sql"), "utf8"));
    const owner = (i) => "00000000-0000-4000-8000-" + String(i).padStart(12,"0");
    const fixed = new Date(Date.now());
    const addOwner = async (i) => {
      await db.query("insert into auth.users values ($1)", [owner(i)]);
      await db.query("insert into public.users values ($1,'es')", [owner(i)]);
    };
    const food = async (i, daysBack, scheduled, zone = 'UTC') => {
      const { rows } = await db.query(`
        insert into public.meals(id,user_id,date) values (gen_random_uuid(),$1,
          ($2::timestamptz at time zone $4)::date - $3::int)
        returning id`, [owner(i), fixed.toISOString(), Number(daysBack), zone]);
      await db.query("insert into public.meal_items(meal_id,is_scheduled) values ($1,$2)", [rows[0].id, scheduled]);
    };
    const claim = async (when = fixed) =>
      (await db.query("select * from public.claim_food_reminders_v1(24,null,$1)", [when.toISOString()])).rows;
    for (let i=1; i<=11; i++) await addOwner(i);

    await db.exec("set role authenticated");
    await db.query("select set_config('test.user_id',$1,false)", [owner(1)]);
    await db.query("insert into public.food_reminder_preferences(user_id) values($1)", [owner(1)]);
    const initial = (await db.query("select enabled,local_minute,next_check_at from public.food_reminder_preferences")).rows[0];
    assert.deepEqual(initial, { enabled:false, local_minute:1140, next_check_at:null });
    // The app's ON CONFLICT DO NOTHING initializer cannot overwrite saved Off.
    const initialize = (i, zone = 'America/New_York') => db.query(`
      insert into public.food_reminder_preferences(user_id,enabled,local_minute,time_zone)
      values ($1,true,1140,$2) on conflict (user_id) do nothing
      returning enabled,local_minute,time_zone`, [owner(i),zone]);
    assert.deepEqual((await initialize(1)).rows, []);
    assert.deepEqual((await db.query("select enabled,local_minute,next_check_at from public.food_reminder_preferences")).rows[0], initial);
    await db.query("select set_config('test.user_id',$1,false)", [owner(11)]);
    assert.deepEqual((await initialize(11)).rows, [{enabled:true,local_minute:1140,time_zone:'America/New_York'}]);
    const clock = (await db.query(`
      select extract(hour from next_check_at at time zone time_zone)::int as local_hour,
             extract(minute from next_check_at at time zone time_zone)::int as local_minute
      from public.food_reminder_preferences`)).rows[0];
    assert.deepEqual(clock, {local_hour:19,local_minute:0});
    await db.query("select set_config('test.user_id',$1,false)", [owner(1)]);
    await assert.rejects(db.query("insert into public.food_reminder_preferences(user_id) values($1)", [owner(2)]));
    await assert.rejects(db.query("update public.food_reminder_preferences set time_zone='Not/AZone'"));
    await assert.rejects(db.query("update public.food_reminder_preferences set local_minute=1440"));
    await assert.rejects(db.query("update public.food_reminder_preferences set next_check_at=now()"));
    await assert.rejects(db.query("select * from public.food_reminder_deliveries"));
    await assert.rejects(claim());
    await db.query(`
      insert into public.food_reminder_preferences(user_id, enabled, local_minute, time_zone, updated_at)
      values($1,true,1140,'America/New_York','2000-01-01T00:00:00Z')
      on conflict(user_id) do update set enabled=excluded.enabled, local_minute=excluded.local_minute,
        time_zone=excluded.time_zone, updated_at=excluded.updated_at`, [owner(1)]);
    const updated = (await db.query(`
      select enabled, extract(hour from next_check_at at time zone 'America/New_York')::int as local_hour,
        updated_at > timestamptz '2025-01-01' as from_server
      from public.food_reminder_preferences`)).rows[0];
    assert.deepEqual(updated, {enabled:true, local_hour:19, from_server:true});
    await db.exec("reset role");

    // Avoid midnight-dependent wall-clock windows in the broad fixture; a separate
    // zone test below exercises a civil date different from UTC.
    fixed.setUTCHours(18, 7, 30, 0);
    await db.query("update public.food_reminder_preferences set time_zone='UTC' where user_id=$1",[owner(1)]);
    for (let i=2; i<=10; i++) {
      const zone = i===7?'Pacific/Kiritimati':'UTC';
      await db.query(`
        insert into public.food_reminder_preferences(user_id,enabled,local_minute,time_zone)
        values ($1,$2,1087,$3)`, [owner(i), i!==6, zone]);
    }
    await db.query("update public.food_reminder_preferences set next_check_at=$1::timestamptz - interval '30 seconds' where enabled",[fixed.toISOString()]);
    await db.query("update public.food_reminder_preferences set next_check_at = $1::timestamptz - interval '11 minutes' where user_id=$2",[fixed.toISOString(),owner(5)]);
    await food(1,true,false);
    await food(2,true,true);
    await food(3,true,false);
    await food(3,false,false);
    await food(4,true,false);
    await food(4,false,true);
    await food(5,true,false);
    await food(6,true,false);
    await food(10,2,false); // Activity before yesterday never qualifies.
    // Owner 11 has no food history; default On alone must not claim a delivery.
    // At 18:07 UTC, Pacific/Kiritimati is already on the following local date.
    await food(7,true,false,'Pacific/Kiritimati');

    // Owner-only rollout leaves the other eligible accounts unclaimed.
    await db.exec("set role service_role");
    const limited = (await db.query("select * from public.claim_food_reminders_v1(24,$1,$2)",
      [owner(1),fixed.toISOString()])).rows;
    assert.deepEqual(limited.map(x=>x.recipient_owner),[owner(1)]);
    const sent = await claim();
    assert.deepEqual(sent.map(x=>x.recipient_owner).sort(),[owner(4),owner(7)]);
    const utcToday = fixed.toISOString().slice(0,10);
    const otherToday = new Intl.DateTimeFormat("sv-SE", {timeZone:"Pacific/Kiritimati"}).format(fixed);
    assert.notEqual(utcToday, otherToday);
    const localDate = (x) => new Date(x.local_date).toISOString().slice(0,10);
    assert.equal(localDate(sent.find(x=>x.recipient_owner===owner(4))),utcToday);
    assert.equal(localDate(sent.find(x=>x.recipient_owner===owner(7))),otherToday);
    assert.equal(sent[0].preferred_language,'es');
    assert.equal((await claim()).length,0);
    await db.exec("reset role");
    await db.query("update public.food_reminder_preferences set next_check_at=$1 where user_id=$2",[fixed.toISOString(),owner(1)]);
    await db.exec("set role service_role");
    assert.equal((await claim()).length,0,"ledger still blocks duplicate after due date is reintroduced");
    await db.exec("reset role");

    // Check send-time blockers using the real clock and two fresh due accounts.
    fixed.setTime(Date.now());
    for (const i of [8,9]) {
      await food(i,true,false);
      await db.query("update public.food_reminder_preferences set next_check_at=$1 where user_id=$2",[fixed.toISOString(),owner(i)]);
    }
    const second = await claim();
    assert.deepEqual(second.map(x=>x.recipient_owner).sort(),[owner(8),owner(9)]);
    const can = async (r) => (await db.query("select public.food_reminder_can_send_v1($1,$2,$3) as ok",
      [r.recipient_owner,localDate(r),r.dispatch_id])).rows[0].ok;
    for (const r of second) assert.equal(await can(r),true);
    await db.query("update public.food_reminder_preferences set enabled=false where user_id=$1",[owner(8)]);
    await food(9,false,false);
    for (const r of second) assert.equal(await can(r),false);
    await db.exec("set role anon");
    await assert.rejects(db.query("select * from public.food_reminder_preferences"));
    await assert.rejects(db.query("select * from public.food_reminder_deliveries"));
    await assert.rejects(claim());
    await db.exec("reset role");
  } finally { await db.close(); }
});
