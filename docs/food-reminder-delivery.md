# Food Reminder delivery

This candidate does not deploy anything or create a scheduled job. Nothing sends
unless both the server flag and operator scheduler are explicitly enabled.
The preference defaults to On at 19:00, independently of the device's
notification permission. An authenticated native app initializes a missing
preference at that device's known local time without opening Settings. This
does not prompt for permission or enable production delivery.

- Preferences: `public.food_reminder_preferences`; editable by the owner only.
  An existing row, including saved Off and custom times, is never replaced by
  initialization. An unknown device time zone does not create a UTC schedule.
  A setting saved after its scheduled minute takes effect the following day. The stored IANA
  time zone defines the account schedule; if a user travels, Preferences must
  save the new zone to move the reminder.
- Worker reads actual diary items. A meal parent with no item or an item with
  `is_scheduled = true` doesn't count. Requires a confirmed item yesterday and
  zero confirmed items today. It never reads meal names, amounts or nutrition.
- A due account is checked once, with a ten-minute grace window and never
  after local midnight. Postgres resolves time zone transitions, including
  nonexistent/repeated local hours. The account/date claim and provider
  idempotency key prevent duplicate sends from overlapping workers. A new
  check immediately before sending suppresses a queued reminder when the
  settings or diary changed after the database claim.
- Provider payload uses the existing OneSignal app and external-account alias
  linkage. It contains generic English/Spanish copy and action routing
  metadata (date and recipient binding), not private food data. One provider
  request per account/date can reach multiple devices signed into that account.
  A provider acceptance is not a proof of device delivery. Uncertain provider
  outcomes are not automatically retried.
- A schedule scans the due-time index; each invocation checks no more than 24
  schedules, and in-flight push requests are limited to eight. Track response
  and job timing; if more than 24 rows consistently become due per minute,
  observe the due queue before changing the cadence or batching.
- Removing an auth account cascades its preferences and delivery ledger
  through their foreign keys. No cleanup or deletion job is installed.

## Verification without sending

```sh
node --experimental-transform-types --test tests/food-reminder-delivery.test.cjs
# Optional for the actual PostgreSQL fixture: install @electric-sql/pglite@0.3.14
# in a temporary tools directory (not the application) and point to its entry:
FOOD_REMINDER_PGLITE_MODULE=/absolute/path/to/pglite/dist/index.js \
  node --experimental-transform-types --test tests/food-reminder-delivery.test.cjs
deno check --no-config supabase/functions/dispatch-food-reminders/index.ts
```

The Edge function takes no address, time or account from a caller's request
body. It accepts only POSTs with the dedicated
`x-food-reminder-cron-secret` header. The Supabase configuration disables JWT
verification for this function because scheduled jobs use that distinct high
entropy secret, not a public project key, user access token, or service role key
in the request. Server-only credentials are never returned or logged.

## Later activation checklist

1. Apply the reviewed migration and deploy only `dispatch-food-reminders`
   with the repository configuration. Do not enable any send or job yet.
2. Confirm existing server-only `ONESIGNAL_APP_ID` and
   `ONESIGNAL_REST_API_KEY`. Set `FOOD_REMINDER_CRON_SECRET` to a fresh
   random secret of at least 32 characters and store the same value in Vault.
   Save the function's project URL in Vault as `food_reminder_project_url`.
   Keep `FOOD_REMINDER_SEND_ENABLED` absent or false while verifying
   unauthorized requests are rejected and authorized checks are no-ops.
3. With explicit permission to send a test push, configure
   `FOOD_REMINDER_ONLY_OWNER` to the disposable account's UUID before
   setting `FOOD_REMINDER_SEND_ENABLED=true`. On iPhone and Android verify
   foreground Food, locked phone/cold launch, already logged, two devices,
   account switching, denial of OS permission, unsubscribing, and day rollover.
   Leave the schedule inactive until the test is authorized.
4. For an approved rollout only, schedule a POST each minute using the
   installed `pg_cron` and `pg_net`, and remove the single-account gate
   only when the actual app version can open the route. Keep existing jobs and
   credentials untouched.

Operator example after the above prerequisites and authorization:

```sql
select cron.schedule(
  'dispatch-food-reminders-v1',
  '* * * * *',
  $job$
    select net.http_post(
      url := cfg.project_url || '/functions/v1/dispatch-food-reminders',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-food-reminder-cron-secret',cfg.cron_secret
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 45000
    )
    from (
      select
        (select decrypted_secret from vault.decrypted_secrets where name='food_reminder_project_url') as project_url,
        (select decrypted_secret from vault.decrypted_secrets where name='food_reminder_cron_secret') as cron_secret
    ) cfg
    where cfg.project_url is not null and cfg.cron_secret is not null;
  $job$
);
```

To stop deliveries, set `FOOD_REMINDER_SEND_ENABLED=false` and use the Cron
Dashboard to deactivate the named job (without touching users' preferences or
other notifications). A request that has already reached the provider can't be
recalled by toggling Settings.
