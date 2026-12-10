export type ClaimedFoodReminder = {
  recipient_owner: string;
  local_date: string;
  dispatch_id: string;
  expires_at: string;
  preferred_language: string | null;
};

type SendResult = "accepted" | "no_subscription" | "failed";
export type DeliveryResult = SendResult | "skipped";

type DispatchDependencies = {
  claim: () => Promise<ClaimedFoodReminder[]>;
  canSend: (row: ClaimedFoodReminder) => Promise<boolean>;
  send: (row: ClaimedFoodReminder) => Promise<SendResult>;
  finish: (row: ClaimedFoodReminder, result: DeliveryResult) => Promise<void>;
};

const WORDS = {
  en: { heading: "Food reminder", content: "Anything left to log today?" },
  es: { heading: "Recordatorio de comida", content: "¿Te quedó algo por registrar hoy?" },
};

export const isUuid = (value: string): boolean =>
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

export async function hasValidCronSecret(expected: string | undefined, supplied: string | null) {
  if (!expected || expected.length < 32 || expected.length > 256 ||
    !supplied || supplied.length > 256) return false;
  const encoder = new TextEncoder();
  const [digest1, digest2] = await Promise.all(
    [expected, supplied].map((value) => crypto.subtle.digest("SHA-256", encoder.encode(value))),
  );
  const a = new Uint8Array(digest1);
  const b = new Uint8Array(digest2);
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i];
  return mismatch === 0;
}

export function buildFoodReminderPayload(
  appId: string,
  row: ClaimedFoodReminder,
  now: number,
) {
  const ttl = Math.min(600, Math.floor((Date.parse(row.expires_at) - now) / 1000));
  if (!Number.isFinite(ttl) || ttl < 1 || !isUuid(row.dispatch_id) ||
    !isUuid(row.recipient_owner) || !/^\d{4}-\d{2}-\d{2}$/.test(row.local_date)) return null;
  // Match the existing OneSignal transport: use an explicit app language if set,
  // otherwise offer both translations so device locale can choose.
  const en = row.preferred_language === "es" ? WORDS.es : WORDS.en;
  const es = row.preferred_language === "en" ? WORDS.en : WORDS.es;
  return {
    app_id: appId,
    include_aliases: { external_id: [row.recipient_owner] },
    target_channel: "push",
    isIos: true,
    isAndroid: true,
    isAnyWeb: false,
    headings: { en: en.heading, es: es.heading },
    contents: { en: en.content, es: es.content },
    data: {
      route: "food-reminder",
      localDate: row.local_date,
      recipientOwner: row.recipient_owner,
    },
    idempotency_key: row.dispatch_id,
    ttl,
  };
}

export async function sendFoodReminder(
  row: ClaimedFoodReminder,
  appId: string,
  apiKey: string,
  request: typeof fetch = fetch,
  clock = Date.now,
): Promise<SendResult> {
  const body = buildFoodReminderPayload(appId, row, clock());
  if (!body) return "failed";
  try {
    const response = await request("https://api.onesignal.com/notifications", {
      method: "POST",
      headers: { "Authorization": "Key " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return "failed";
    const parsed = await response.json();
    if (typeof parsed?.id !== "string") return "failed";
    return parsed.id.trim() !== "" ? "accepted" : "no_subscription";
  } catch {
    // No automatic retry after an uncertain remote write. The daily ledger already
    // prevents a later invocation from sending this reminder a second time.
    return "failed";
  }
}

export async function runFoodReminderDispatch(deps: DispatchDependencies) {
  const rows = await deps.claim();
  const totals = {
    claimed: rows.length, accepted: 0, no_subscription: 0, skipped: 0, failed: 0, result_write_failed: 0,
  };
  for (let start = 0; start < rows.length; start += 8) {
    await Promise.all(rows.slice(start, start + 8).map(async (row) => {
      let result: DeliveryResult;
      try {
        result = await deps.canSend(row) ? await deps.send(row) : "skipped";
      } catch {
        // A query error is never permission to send.
        result = "failed";
      }
      totals[result]++;
      try {
        await deps.finish(row, result);
      } catch {
        totals.result_write_failed++;
      }
    }));
  }
  return totals;
}
