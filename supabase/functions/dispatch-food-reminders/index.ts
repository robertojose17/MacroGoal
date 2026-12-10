import { createClient } from "npm:@supabase/supabase-js@2.83.0";
import {
  type ClaimedFoodReminder, hasValidCronSecret, isUuid, runFoodReminderDispatch, sendFoodReminder,
} from "./dispatch.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (!await hasValidCronSecret(
    Deno.env.get("FOOD_REMINDER_CRON_SECRET"), req.headers.get("x-food-reminder-cron-secret"),
  )) return new Response(null, { status: 401 });

  if (Deno.env.get("FOOD_REMINDER_SEND_ENABLED") !== "true") {
    return Response.json({ enabled: false });
  }

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const appId = Deno.env.get("ONESIGNAL_APP_ID");
  const apiKey = Deno.env.get("ONESIGNAL_REST_API_KEY");
  const onlyOwner = Deno.env.get("FOOD_REMINDER_ONLY_OWNER") || null;
  if (!url || !serviceKey || !appId || !apiKey || (onlyOwner !== null && !isUuid(onlyOwner))) {
    console.error("[dispatch-food-reminders] invalid server configuration");
    return Response.json({ error: "server_configuration" }, { status: 503 });
  }

  // No recipient, time, or limit is accepted from request input.
  const db = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    const totals = await runFoodReminderDispatch({
      claim: async () => {
        const { data, error } = await db.rpc("claim_food_reminders_v1", {
          p_limit: 24, p_only_owner: onlyOwner,
        }).abortSignal(AbortSignal.timeout(6000));
        if (error || !Array.isArray(data)) throw new Error("claim_failed");
        return data as ClaimedFoodReminder[];
      },
      canSend: async (row) => {
        const { data, error } = await db.rpc("food_reminder_can_send_v1", {
          p_owner: row.recipient_owner, p_local_date: row.local_date, p_dispatch_id: row.dispatch_id,
        }).abortSignal(AbortSignal.timeout(4500));
        if (error) throw new Error("eligibility_failed");
        return data === true;
      },
      send: (row) => sendFoodReminder(row, appId, apiKey),
      finish: async (row, result) => {
        const { error } = await db.from("food_reminder_deliveries").update({ result })
          .eq("dispatch_id", row.dispatch_id)
          .eq("result", "claimed").abortSignal(AbortSignal.timeout(4000));
        if (error) throw new Error("result_write_failed");
      },
    });
    console.log("[dispatch-food-reminders]", totals);
    return Response.json(totals);
  } catch {
    console.error("[dispatch-food-reminders] failed to dispatch");
    return Response.json({ error: "dispatch_failed" }, { status: 502 });
  }
});
