# Freeway Motor Sales CRM — v2.0 Rebuild Spec

Reference snapshot of the v1 system, captured 2026-08-04 from the live
Supabase project `zozzrxlpjuakycrqqxnv` (`autodesk-crm`, org *FMSC Builds*).
Row counts and schema are read from production, not from migration files.

---

## 1. What the system does

A CRO (Customer Relations Officer) tool for the service department of a
Mitsubishi dealership in Cabanatuan, Nueva Ecija. Core job: get customers who
bought a vehicle back in for their **1,000 km / 1-month PMS** (Periodic
Maintenance Service), via SMS, and book them into a service slot.

Two audiences:
- **Internal** — CRO staff (Bernadette) working a customer list, sending SMS,
  logging calls, reading replies.
- **Public** — customers hitting a no-login booking page from an SMS link.

---

## 2. Feature inventory

| # | Feature | Status in v1 | Notes for v2 |
|---|---------|--------------|--------------|
| 1 | **Customer library** — sortable/searchable table of 773 customers | ✅ working | Core. Keep. |
| 2 | **Excel/CSV import** — xlsx parse, VIN dedupe, preview before commit | ✅ working | Silent-failure UX fixed 2026-08-04. Keep logic, improve feedback. |
| 3 | **SMS approval queue** — draft per customer, edit, approve/reject | ✅ working | Human-in-the-loop gate. Keep — this is a real safeguard. |
| 4 | **Message presets** — up to 5 saved templates with `{NAME}`/`{VEHICLE}`/`{GREETING}` substitution | ✅ working | Keep. Extend placeholders. |
| 5 | **Send SMS** via TextBee Android gateway | ⚠️ blocked by quota | Works; monthly cap exhausted. See §6. |
| 6 | **Replies inbox** — inbound SMS, realtime, threaded per customer | ✅ working | Depends on Supabase Realtime. Main reason not to leave Supabase. |
| 7 | **Activity logs** — SMS + call history | ⚠️ constrained | `type` check constraint is too narrow. See §4 gotchas. |
| 8 | **Call logging** — 3 attempt slots, contacted/uncontacted + reason | ✅ working | Keep. |
| 9 | **Public booking page** (`/book?ref=PHONE`) | ✅ working | Mobile-first, no auth, phone pre-fill. |
| 10 | **Slot generation** — Mon–Sat, 9am–4pm PHT, 8/day, 30-day window | ✅ working | 200 slots currently seeded. |
| 11 | **Atomic slot booking** — optimistic lock, 409 on race | ✅ working | Good pattern, carry over verbatim. |
| 12 | **Missed-call webhook** — stamps customer, sends booking link | ❌ **dead** | Returns 403 to everything — secret was never set. |
| 13 | **Auth** — staff login | ✅ working | Supabase Auth. **1 user:** `martin@crodashboard.local`. |
| 14 | **Dashboard** — overdue PMS, queue count, totals | ✅ working | Keep. |

### Not built yet (candidates for v2)
- Pipeline / funnel view (lead → contacted → booked → serviced → repeat)
- Automated PMS reminder scheduling driven by `last_pms` / `released_date`
- Per-CRO performance reporting
- Vehicle service history keyed by VIN
- Opt-out (STOP) handling — messages advertise it but nothing processes it

---

## 3. Live data volumes

| Table | Rows | Note |
|---|---|---|
| `customers` | 773 | 770 via import, last import 2026-05-28 |
| `conversations` | 585 | ⚠️ TextBee shows **817** messages — ~232 inbound lost while the project was paused |
| `available_slots` | 200 | |
| `activity_logs` | 30 | |
| `presets` | 3 | |
| `sms_queue` | 1 | |
| `appointments` | 0 | Feature shipped but never used in production |

**Migration note:** `customers` is reproducible from `1st Retention.xlsx`
(176/334/331/298 rows across Feb/Mar/Apr/May sheets). `conversations` and
`activity_logs` exist **only** in the database — dump them before any teardown.

---

## 4. Database schema (as built)

Postgres via Supabase. RLS enabled on every table.

### `customers`
```sql
create table customers (
  id                   text primary key,   -- ⚠️ TEXT, not uuid
  vin                  text,
  dealer               text,
  cs_no                text,
  name                 text not null,
  phone                text,
  model                text,
  vehicle              text,
  released_date        date,
  last_pms             date,
  call1                date,               -- 3 call attempt slots
  call2                date,
  call3                date,
  contacted            boolean default false,
  uncontacted_remarks  text default '',
  booked               boolean default false,
  sms1                 date,               -- 3 SMS attempt slots
  sms2                 date,
  sms3                 date,
  address              text default '',
  plate                text default '',
  year_bought          integer,
  created_at           timestamptz default now(),
  -- added by scheduling migration:
  appointment_id       uuid references appointments(id) on delete set null,
  missed_call_at       timestamptz
);
```

### `sms_queue`
```sql
create table sms_queue (
  id           text primary key,
  customer_id  text references customers(id) on delete set null,
  name         text, phone text, vehicle text,
  message      text default '',
  created_at   timestamptz default now()
);
```

### `activity_logs`
```sql
create table activity_logs (
  id         text primary key,
  type       text check (type in ('sms','call')),   -- ⚠️ see gotchas
  name       text, phone text,
  message    text default '',
  status     text,
  duration   text default '—',
  remarks    text default '',
  datetime   text,                                   -- ⚠️ display string, not a timestamp
  created_at timestamptz default now()
);
```

### `conversations`
```sql
create table conversations (
  id          text primary key,
  customer_id text references customers(id) on delete set null,
  direction   text check (direction in ('inbound','outbound')),
  phone       text,
  message     text default '',
  status      text,
  created_at  timestamptz default now()
);
```

### `presets`
```sql
create table presets (
  id text primary key, name text not null, text text not null,
  created_at timestamptz default now()
);
```

### `available_slots`
```sql
create table available_slots (
  id            uuid primary key default gen_random_uuid(),
  slot_datetime timestamptz not null unique,
  is_booked     boolean not null default false,
  created_at    timestamptz not null default now()
);
```

### `appointments`
```sql
create table appointments (
  id          uuid primary key default gen_random_uuid(),
  customer_id text references customers(id) on delete set null,
  slot_id     uuid not null unique references available_slots(id) on delete restrict,
  status      text not null default 'pending'
              check (status in ('pending','confirmed','cancelled','completed')),
  source      text not null default 'manual' check (source in ('auto','manual')),
  notes       text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()   -- maintained by trigger
);
```

### Schema gotchas to fix in v2

1. **`customers.id` is `text`, not `uuid`.** Every FK referencing it must also
   be `text`. IDs are app-generated strings (`imp_<vin>_<ts>`, `cust_book_<ts>`).
   In v2 use real `uuid` PKs and keep the legacy id as a `legacy_id` column.
2. **`activity_logs.type` only allows `'sms'` or `'call'`.** This blocked
   logging missed-call events under their own type — they're currently written
   as `type='sms'` with `status='Missed Call SMS'`. Widen the enum in v2.
3. **`activity_logs.datetime` is a formatted display string** (`"Today, Aug 4, 3:12 PM"`),
   not a timestamp. Unsortable and unqueryable. Drop it; format from `created_at`.
4. **No opt-out table.** Messages say "reply STOP to opt out" but nothing
   records or honours it. Add `opted_out_at` on customers + STOP parsing.
5. **No `updated_at` on customers** — can't tell when a record last changed.
6. **Phone stored inconsistently** — `+63 917 123 4567` (display-formatted) in
   `customers`, `+639171234567` (E.164) in `conversations`. Every lookup does a
   fuzzy "last 10 digits" match. Store E.164 canonically in v2, format on render.

---

## 5. Edge Functions (Deno, deployed)

| Function | Auth | Purpose |
|---|---|---|
| `send-sms` | JWT | Send via TextBee, log to `conversations` + `activity_logs` |
| `receive-sms` | webhook | TextBee inbound → `conversations` |
| `book-slot` | **public** | Atomic slot claim → find/create customer → appointment → confirm SMS |
| `get-available-slots` | **public** | Unbooked slots, PHT-formatted display strings |
| `generate-slots` | JWT | Seed Mon–Sat 9am–4pm PHT slots, 30-day window |
| `missed-call-webhook` | secret header | Stamp `missed_call_at` + `call1/2/3`, send booking link |
| `debug-env` | — | Scratch; delete in v2 |

### Critical config state
**No custom secrets are set on the project.** Consequences:
- `MISSED_CALL_WEBHOOK_SECRET` unset → `missed-call-webhook` 403s on every request
- `send-sms` (deployed version) has the **TextBee API key and the Supabase
  `service_role` key hardcoded in its source** — move to env and rotate in v2

---

## 6. External integrations & real-world constraints

### TextBee (SMS gateway)
Android app on a Samsung SM-A115F with a **Globe** SIM (`0945 155 3021`).

- Free tier: **300/month, 50/day**, `bulkSendLimit` 50
- **Received messages consume the same quota.** 793 received vs 24 sent —
  inbound is ~97% of consumption. This is what exhausted the plan, not sending.
- Throughput ceiling: `smsSendDelaySeconds: 5` → ~12 messages/minute
- Single point of failure: one phone. Keep it powered and on stable WiFi.

### Carrier limits (independent of TextBee — often the tighter cap)
Customer network mix across 720 unique numbers:

| Network | Share | Unli-Globe covers? |
|---|---|---|
| Globe / TM | 71.5% | ✅ |
| Smart / TNT / Sun | 20.0% | ❌ billed |
| DITO | 2.9% | ❌ billed |
| unknown prefix | 5.6% | ⚠️ verify |

- ~23% off-network → per-text charges or small daily allowances
- Globe **Fair Use Policy** throttles bulk sending (~100–200 SMS/day)
- **Carriers count segments, not messages.** The current PMS template is ~500
  chars and contains `–`, `—`, and `📞`, forcing UCS-2 (67 chars/segment) →
  **8 segments each**. ASCII-only would be 4. A 720-person blast is ~2,880–5,760
  SMS to the carrier — squarely in FUP/anti-spam territory.
- Bulk commercial SMS from a consumer prepaid SIM risks **SIM suspension**,
  which would take out sending, the replies inbox, and the customer-facing
  number simultaneously. A registered Globe business/A2P plan is the safe path.

### Why not Twilio
Twilio does not offer PH local numbers for SMS. Sending would use an
international long code or alphanumeric sender ID — and **alphanumeric IDs
cannot receive replies at all**, which kills the replies inbox. Cost is also
~$155–310 per 773-customer blast at 4–8 segments.

---

## 7. Stack & v2 recommendations

**v1 stack:** React 18 + Vite SPA → Vercel · Supabase (Postgres, Auth, Edge
Functions, Realtime, RLS, pg_cron) · TextBee · xlsx (SheetJS) · Tailwind ·
lucide-react

### Keep
- **Supabase.** Five features in use (Postgres, Auth, Edge Functions, Realtime,
  cron). Neon replaces only the first. Realtime powers the replies inbox.
- The **atomic slot-claim pattern** in `book-slot` — `UPDATE ... WHERE
  is_booked = false`, 409 on zero rows. Correct and race-safe.
- The **human approval gate** on outbound SMS.

### Fix
1. **Split `CRODashboard.jsx` — 1,861 lines, ~10 components, all data fetching
   and handlers in one file.** This is the single biggest obstacle to adding
   features. Target: `src/components/` (one per view), `src/lib/` (data access),
   `src/hooks/` (loading/realtime).
2. **Centralise data access.** `supabase.from(...)` calls are scattered through
   the component tree.
3. **Surface errors.** v1 returned TextBee failures nested under `textbee`
   while the UI read `result.error` — every failure displayed as
   "Unknown error" and sent debugging in the wrong direction for weeks.
   Persist failure reasons to `activity_logs.remarks`.
4. **Never fail silently in the UI.** The importer rendered no button and no
   message when there was nothing new to import, and looked broken.
5. **Secrets in env, not source.** Rotate the exposed TextBee + service_role keys.
6. **Keep the DB warm.** Supabase free pauses after 7 days idle and needs a
   *manual* unpause — this caused a ~2 month outage and ~232 lost inbound
   messages. Add a weekly cron ping, or accept it once usage is daily.

### Account hygiene
v1 runs on personal accounts. Move Supabase, TextBee, and Vercel to a business
email with a recovery address someone at the dealership can reach — otherwise
access is lost when the owner is unavailable.
