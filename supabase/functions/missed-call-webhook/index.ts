import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL         = Deno.env.get("SUPABASE_URL")                 ?? "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")    ?? "";
const WEBHOOK_SECRET       = Deno.env.get("MISSED_CALL_WEBHOOK_SECRET")   ?? "";
const APP_URL              = Deno.env.get("APP_URL") ?? "https://sms-automation-three.vercel.app";

const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Headers": "*, X-Webhook-Secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function digitsOnly(s: string): string {
  return s.replace(/\D/g, "");
}

/**
 * Normalise any PH mobile format to 09XXXXXXXXX.
 *   +639XXXXXXXXX  → 09XXXXXXXXX
 *   639XXXXXXXXX   → 09XXXXXXXXX
 *   9XXXXXXXXX     → 09XXXXXXXXX
 *   09XXXXXXXXX    → 09XXXXXXXXX (no-op)
 */
function normalizePhone(raw: string): string {
  const d = digitsOnly(raw);
  if (d.startsWith("63") && d.length === 12) return "0" + d.slice(2);
  if (d.startsWith("9")  && d.length === 10) return "0" + d;
  return d; // already 09XXXXXXXXX or unknown — return as-is
}

function nowLabel(): string {
  return new Date().toLocaleString("en-US", {
    month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit",
  });
}

function todayDate(): string {
  // Returns YYYY-MM-DD in UTC (close enough; call1/2/3 are date columns)
  return new Date().toISOString().slice(0, 10);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST")    return json({ error: "Method not allowed" }, 405);

  // ── Auth ─────────────────────────────────────────────────────────────────────
  const secret = req.headers.get("X-Webhook-Secret") ?? "";
  if (!WEBHOOK_SECRET || secret !== WEBHOOK_SECRET) {
    return json({ error: "Forbidden" }, 403);
  }

  // ── Parse body ────────────────────────────────────────────────────────────────
  let caller_number: string;
  try {
    const b    = await req.json();
    caller_number = b.caller_number ?? "";
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (!caller_number) {
    return json({ error: "Missing required field: caller_number" }, 400);
  }

  const phone = normalizePhone(caller_number);

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  // ── Look up customer ──────────────────────────────────────────────────────────
  const phoneDigits = digitsOnly(phone);
  const { data: allCustomers } = await supabase
    .from("customers")
    .select("id, name, phone, call1, call2, call3");

  const customer = (allCustomers ?? []).find((c) =>
    digitsOnly(c.phone ?? "").slice(-10) === phoneDigits.slice(-10)
  ) ?? null;

  const customerFound = customer !== null;

  // ── Update customer record ────────────────────────────────────────────────────
  if (customerFound) {
    const today  = todayDate();
    const update: Record<string, unknown> = { missed_call_at: new Date().toISOString() };

    if (!customer.call1)      update.call1 = today;
    else if (!customer.call2) update.call2 = today;
    else                      update.call3 = today;

    await supabase
      .from("customers")
      .update(update)
      .eq("id", customer.id);
  }

  // ── Build message ─────────────────────────────────────────────────────────────
  const firstName   = customerFound ? ` ${customer.name.split(" ")[0]}` : "";
  const bookingUrl  = `${APP_URL}/book?ref=${encodeURIComponent(phone)}`;
  const message     =
    `Hi${firstName}! Sorry we missed your call at Freeway Motor Sales. ` +
    `Book a time with us here: ${bookingUrl} — reply STOP to opt out`;

  // ── Send SMS ──────────────────────────────────────────────────────────────────
  let smsSent = false;
  try {
    const smsRes = await fetch(`${SUPABASE_URL}/functions/v1/send-sms`, {
      method:  "POST",
      headers: {
        "Content-Type":  "application/json",
        "Authorization": `Bearer ${SUPABASE_SERVICE_KEY}`,
      },
      body: JSON.stringify({
        customerId: customer?.id ?? null,
        phone,
        message,
        name:    customer?.name ?? "Valued Customer",
        vehicle: "",
      }),
    });
    smsSent = smsRes.ok;
    if (!smsRes.ok) console.warn("send-sms non-OK:", await smsRes.text());
  } catch (err) {
    console.warn("send-sms call failed:", err);
  }

  // ── Log to activity_logs ──────────────────────────────────────────────────────
  // type='sms' is required by the DB check constraint; status differentiates this event
  await supabase.from("activity_logs").insert({
    id:       `missed_${Date.now()}`,
    type:     "sms",
    name:     customer?.name ?? "Unknown",
    phone,
    message,
    status:   "Missed Call SMS",
    remarks:  customerFound
      ? `Customer found (ID: ${customer.id})`
      : "No matching customer record",
    datetime: nowLabel(),
  });

  return json({ success: true, customer_found: customerFound, sms_sent: smsSent });
});
