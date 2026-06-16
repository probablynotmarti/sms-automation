-- ── Customers ─────────────────────────────────────────────────────────────────
create table if not exists customers (
  id                   text primary key,
  vin                  text,
  dealer               text,
  cs_no                text,
  name                 text not null,
  phone                text,
  model                text,
  vehicle              text,
  released_date        date,
  last_pms             date,
  call1                date,
  call2                date,
  call3                date,
  contacted            boolean default false,
  uncontacted_remarks  text default '',
  booked               boolean default false,
  sms1                 date,
  sms2                 date,
  sms3                 date,
  address              text default '',
  plate                text default '',
  year_bought          integer,
  created_at           timestamptz default now()
);

-- ── SMS Queue ─────────────────────────────────────────────────────────────────
create table if not exists sms_queue (
  id           text primary key,
  customer_id  text references customers(id) on delete set null,
  name         text,
  phone        text,
  vehicle      text,
  message      text default '',
  created_at   timestamptz default now()
);

-- ── Activity Logs ─────────────────────────────────────────────────────────────
create table if not exists activity_logs (
  id         text primary key,
  type       text check (type in ('sms', 'call')),
  name       text,
  phone      text,
  message    text default '',
  status     text,
  duration   text default '—',
  remarks    text default '',
  datetime   text,
  created_at timestamptz default now()
);

-- ── Presets ───────────────────────────────────────────────────────────────────
create table if not exists presets (
  id         text primary key,
  name       text not null,
  text       text not null,
  created_at timestamptz default now()
);

-- ── Conversations ─────────────────────────────────────────────────────────────
create table if not exists conversations (
  id          text primary key,
  customer_id text references customers(id) on delete set null,
  direction   text check (direction in ('inbound', 'outbound')),
  phone       text,
  message     text default '',
  status      text,
  created_at  timestamptz default now()
);

-- ── RLS ───────────────────────────────────────────────────────────────────────
alter table customers     enable row level security;
alter table sms_queue     enable row level security;
alter table activity_logs enable row level security;
alter table presets       enable row level security;
alter table conversations enable row level security;

create policy "auth_all_customers"     on customers     for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy "auth_all_sms_queue"     on sms_queue     for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy "auth_all_activity_logs" on activity_logs for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy "auth_all_presets"       on presets       for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy "auth_all_conversations" on conversations for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
