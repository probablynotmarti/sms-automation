import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Secrets come from Edge Function env — never hardcode them in source.
const TEXTBEE_API_KEY      = Deno.env.get("TEXTBEE_API_KEY")           ?? "";
const TEXTBEE_DEVICE_ID    = Deno.env.get("TEXTBEE_DEVICE_ID")         ?? "";
const SUPABASE_URL         = Deno.env.get("SUPABASE_URL")              ?? "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("63") && digits.length === 12) return "+" + digits;
  if (digits.startsWith("0")  && digits.length === 11) return "+63" + digits.slice(1);
  if (digits.length === 10    && digits.startsWith("9")) return "+63" + digits;
  return "+" + digits;
}

/**
 * Turn TextBee's various error shapes into one human-readable sentence.
 * TextBee replies with `error` on validation failures and `message` on quota
 * failures, so checking only one field loses the reason.
 */
function describeTextbeeError(status: number, data: Record<string, any>): string {
  if (data?.hasReachedLimit || status === 429) {
    const monthly = data?.monthlyRemaining;
    const daily   = data?.dailyRemaining;
    if (monthly === 0) {
      return `TextBee monthly SMS limit reached (0 of ${data?.monthlyLimit ?? "?"} left this billing period). ` +
             `Sending resumes next billing period, or upgrade the TextBee plan.`;
    }
    if (daily === 0) {
      return `TextBee daily SMS limit reached (0 of ${data?.dailyLimit ?? "?"} left today). Try again tomorrow.`;
    }
    return data?.message ?? "TextBee rate/quota limit reached.";
  }
  if (status === 401 || status === 403) {
    return "TextBee rejected the API key (401/403). Check TEXTBEE_API_KEY.";
  }
  return data?.error ?? data?.message ?? `TextBee returned HTTP ${status}.`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });

  try {
    if (!TEXTBEE_API_KEY || !TEXTBEE_DEVICE_ID) {
      return json({
        success: false,
        error: "Server not configured: TEXTBEE_API_KEY and/or TEXTBEE_DEVICE_ID secret is missing.",
      }, 500);
    }

    const { customerId, phone, message, name, vehicle } = await req.json();

    if (!phone || !message) {
      return json({ success: false, error: "Missing phone or message" }, 400);
    }

    const formatted = normalizePhone(phone);

    const tbRes = await fetch(
      `https://api.textbee.dev/api/v1/gateway/devices/${TEXTBEE_DEVICE_ID}/sendSMS`,
      {
        method:  "POST",
        headers: { "x-api-key": TEXTBEE_API_KEY, "Content-Type": "application/json" },
        body:    JSON.stringify({ recipients: [formatted], message }),
      }
    );

    const tbData  = await tbRes.json().catch(() => ({}));
    const success = tbRes.ok;
    const reason  = success ? null : describeTextbeeError(tbRes.status, tbData);

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
    const now = Date.now();

    await supabase.from("conversations").insert({
      id:          `conv_out_${now}`,
      customer_id: customerId || null,
      direction:   "outbound",
      phone:       formatted,
      message,
      status:      success ? "sent" : "failed",
    });

    const dt = new Date().toLocaleString("en-US", {
      month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    });

    // Persist the failure reason so past failures stay diagnosable.
    await supabase.from("activity_logs").insert({
      id:       `sms_${now}`,
      type:     "sms",
      name:     name || "Unknown",
      phone:    formatted,
      message,
      status:   success ? "Sent" : "Failed",
      remarks:  reason ?? "",
      datetime: `Today, ${dt}`,
    });

    // `error` is returned at the top level — the dashboard reads result.error.
    return json({
      success,
      error:   reason,
      textbee: tbData,
      quota: {
        dailyRemaining:   tbData?.dailyRemaining   ?? null,
        monthlyRemaining: tbData?.monthlyRemaining ?? null,
        monthlyLimit:     tbData?.monthlyLimit     ?? null,
      },
    });
  } catch (err) {
    return json({ success: false, error: String(err) }, 500);
  }
});
