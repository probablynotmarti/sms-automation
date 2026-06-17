import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL       = Deno.env.get("SUPABASE_URL")              ?? "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const PHT_OFFSET_MS = 8 * 60 * 60 * 1000; // Asia/Manila = UTC+8, no DST

const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function digitsOnly(s: string): string {
  return s.replace(/\D/g, "");
}

const WEEKDAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const MONTHS   = ["January","February","March","April","May","June",
                  "July","August","September","October","November","December"];

function phtDate(utc: Date): Date {
  return new Date(utc.getTime() + PHT_OFFSET_MS);
}

function fmtDate(pht: Date): string {
  return `${WEEKDAYS[pht.getUTCDay()]}, ${MONTHS[pht.getUTCMonth()]} ${pht.getUTCDate()}, ${pht.getUTCFullYear()}`;
}

function fmtTime(pht: Date): string {
  const h    = pht.getUTCHours();
  const h12  = h % 12 === 0 ? 12 : h % 12;
  const ampm = h >= 12 ? "PM" : "AM";
  return `${h12}:${String(pht.getUTCMinutes()).padStart(2, "0")} ${ampm}`;
}

function nowLabel(): string {
  const dt = new Date().toLocaleString("en-US", {
    month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit",
  });
  return `Today, ${dt}`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

// ── Main handler ──────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST")    return json({ error: "Method not allowed" }, 405);

  // Parse body
  let slot_id: string, customer_name: string, customer_phone: string;
  try {
    const b = await req.json();
    slot_id        = b.slot_id        ?? "";
    customer_name  = b.customer_name  ?? "";
    customer_phone = b.customer_phone ?? "";
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (!slot_id || !customer_name || !customer_phone) {
    return json({ error: "Missing required fields: slot_id, customer_name, customer_phone" }, 400);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  // ── Step 1: Atomically claim the slot ────────────────────────────────────────
  // UPDATE ... WHERE is_booked = false is atomic in Postgres.
  // Only one concurrent request will match; the other gets 0 rows → 409.
  const { data: claimed, error: claimErr } = await supabase
    .from("available_slots")
    .update({ is_booked: true })
    .eq("id", slot_id)
    .eq("is_booked", false)
    .select("id, slot_datetime");

  if (claimErr) return json({ error: "Database error while claiming slot" }, 500);

  if (!claimed || claimed.length === 0) {
    return json({ error: "slot_taken" }, 409);
  }

  const slot         = claimed[0];
  const slotUtc      = new Date(slot.slot_datetime);
  const slotPHT      = phtDate(slotUtc);
  const display_date = fmtDate(slotPHT);
  const display_time = fmtTime(slotPHT);

  // ── Step 2: Find or create customer by phone ──────────────────────────────
  const phoneDigits = digitsOnly(customer_phone);

  const { data: allCustomers } = await supabase
    .from("customers")
    .select("id, name, phone");

  const existing = (allCustomers ?? []).find((c) =>
    digitsOnly(c.phone ?? "").slice(-10) === phoneDigits.slice(-10)
  );

  let customerId: string;

  if (existing) {
    customerId = existing.id;
  } else {
    customerId = `cust_book_${Date.now()}`;
    const { error: insertCustErr } = await supabase.from("customers").insert({
      id:    customerId,
      name:  customer_name,
      phone: customer_phone,
    });
    if (insertCustErr) {
      // Roll back slot claim
      await supabase.from("available_slots").update({ is_booked: false }).eq("id", slot_id);
      return json({ error: "Failed to create customer record" }, 500);
    }
  }

  // ── Step 3: Create appointment ────────────────────────────────────────────
  const { data: appointment, error: apptErr } = await supabase
    .from("appointments")
    .insert({
      customer_id: customerId,
      slot_id:     slot.id,
      status:      "pending",
      source:      "auto",
      notes:       `Booked via self-service page — ${display_date} ${display_time}`,
    })
    .select("id")
    .single();

  if (apptErr || !appointment) {
    // Roll back slot claim
    await supabase.from("available_slots").update({ is_booked: false }).eq("id", slot_id);
    return json({ error: "Failed to create appointment" }, 500);
  }

  // ── Step 4: Update customer record ───────────────────────────────────────
  await supabase
    .from("customers")
    .update({ appointment_id: appointment.id, booked: true })
    .eq("id", customerId);

  // ── Step 5: Log booking to activity_logs ──────────────────────────────────
  const firstName = customer_name.split(" ")[0];
  const confirmMsg = `Hi ${firstName}! Your appointment at Freeway Motor Sales is confirmed for ${display_date} at ${display_time}. See you then!`;

  await supabase.from("activity_logs").insert({
    id:       `book_${Date.now()}`,
    type:     "sms",
    name:     customer_name,
    phone:    customer_phone,
    message:  confirmMsg,
    status:   "Booking Confirmed",
    remarks:  `Appointment ID: ${appointment.id}`,
    datetime: nowLabel(),
  });

  // ── Step 6: Send confirmation SMS (non-blocking) ──────────────────────────
  // Failure here does NOT cancel the booking — we log it and move on.
  try {
    const smsRes = await fetch(`${SUPABASE_URL}/functions/v1/send-sms`, {
      method:  "POST",
      headers: {
        "Content-Type":  "application/json",
        "Authorization": `Bearer ${SUPABASE_SERVICE_KEY}`,
      },
      body: JSON.stringify({
        customerId,
        phone:   customer_phone,
        message: confirmMsg,
        name:    customer_name,
        vehicle: "",
      }),
    });

    if (!smsRes.ok) {
      // Patch the booking log to reflect the SMS failure
      console.warn("send-sms returned non-OK:", await smsRes.text());
    }
  } catch (smsErr) {
    console.warn("send-sms call failed (booking still confirmed):", smsErr);
  }

  // ── Step 7: Return success ─────────────────────────────────────────────────
  return json({
    appointment_id: appointment.id,
    slot_datetime:  slot.slot_datetime,
    display_date,
    display_time,
  });
});
