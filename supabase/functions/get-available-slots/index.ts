import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Both vars are injected automatically by `supabase functions serve` locally
// and by the Supabase runtime in production.
const SUPABASE_URL      = Deno.env.get("SUPABASE_URL")              ?? "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const PHT_OFFSET_MS  = 8 * 60 * 60 * 1000; // UTC+8, Asia/Manila has no DST
const DAY_MS         = 24 * 60 * 60 * 1000;
const MAX_DAYS_AHEAD = 14;

const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const WEEKDAYS  = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const MONTHS    = ["January","February","March","April","May","June",
                   "July","August","September","October","November","December"];

// d is a Date whose *UTC* fields already represent PHT local time
function fmtDate(d: Date): string {
  return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

function fmtTime(d: Date): string {
  const h    = d.getUTCHours();
  const ampm = h >= 12 ? "PM" : "AM";
  const h12  = h % 12 === 0 ? 12 : h % 12;
  const m    = String(d.getUTCMinutes()).padStart(2, "0");
  return `${h12}:${m} ${ampm}`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS });
  }

  const supabase  = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
  const url       = new URL(req.url);
  const dateParam = url.searchParams.get("date"); // optional: YYYY-MM-DD in PHT

  const nowUtc = new Date();

  let query = supabase
    .from("available_slots")
    .select("id, slot_datetime")
    .eq("is_booked", false)
    .gt("slot_datetime", nowUtc.toISOString())
    .order("slot_datetime", { ascending: true });

  if (dateParam) {
    // Convert PHT calendar day → UTC window
    // e.g. 2025-06-21 PHT  →  2025-06-20T16:00:00Z  …  2025-06-21T15:59:59Z
    const [y, mo, d] = dateParam.split("-").map(Number);
    const startUtc = new Date(Date.UTC(y, mo - 1, d, -PHT_OFFSET_MS / 3_600_000, 0, 0));
    const endUtc   = new Date(startUtc.getTime() + DAY_MS);
    query = query
      .gte("slot_datetime", startUtc.toISOString())
      .lt("slot_datetime",  endUtc.toISOString());
  } else {
    const maxUtc = new Date(nowUtc.getTime() + MAX_DAYS_AHEAD * DAY_MS);
    query = query.lte("slot_datetime", maxUtc.toISOString());
  }

  const { data, error } = await query;

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...CORS, "Content-Type": "application/json" } }
    );
  }

  const result = (data ?? []).map((row) => {
    const pht = new Date(new Date(row.slot_datetime).getTime() + PHT_OFFSET_MS);
    return {
      id:           row.id,
      slot_datetime: row.slot_datetime,
      display_date:  fmtDate(pht),
      display_time:  fmtTime(pht),
    };
  });

  return new Response(
    JSON.stringify(result),
    { headers: { ...CORS, "Content-Type": "application/json" } }
  );
});
