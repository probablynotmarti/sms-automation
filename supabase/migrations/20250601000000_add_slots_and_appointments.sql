-- ── available_slots ────────────────────────────────────────────────────────────
create table if not exists available_slots (
  id            uuid        primary key default gen_random_uuid(),
  slot_datetime timestamptz not null unique,
  is_booked     boolean     not null default false,
  created_at    timestamptz not null default now()
);

-- ── appointments ───────────────────────────────────────────────────────────────
create table if not exists appointments (
  id          uuid        primary key default gen_random_uuid(),
  customer_id text        references customers(id) on delete set null,
  slot_id     uuid        not null unique references available_slots(id) on delete restrict,
  status      text        not null default 'pending'
              check (status in ('pending','confirmed','cancelled','completed')),
  source      text        not null default 'manual'
              check (source in ('auto','manual')),
  notes       text        not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Auto-refresh updated_at
create or replace function set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger appointments_updated_at
  before update on appointments
  for each row execute function set_updated_at();

-- ── Extend customers ───────────────────────────────────────────────────────────
alter table customers
  add column if not exists appointment_id uuid references appointments(id) on delete set null,
  add column if not exists missed_call_at timestamptz;

-- ── RLS ────────────────────────────────────────────────────────────────────────
alter table available_slots enable row level security;
alter table appointments     enable row level security;

create policy "public_select_available_slots"
  on available_slots for select using (true);

create policy "auth_insert_available_slots"
  on available_slots for insert
  with check (auth.role() = 'authenticated');

create policy "auth_update_available_slots"
  on available_slots for update
  using  (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

create policy "auth_delete_available_slots"
  on available_slots for delete
  using (auth.role() = 'authenticated');

create policy "auth_all_appointments"
  on appointments for all
  using  (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

-- Supabase cloud grants these automatically; needed explicitly in local dev
grant usage  on schema public to anon, authenticated, service_role;
grant all    on all tables    in schema public to service_role, authenticated;
grant all    on all sequences in schema public to service_role, authenticated;
grant select on all tables    in schema public to anon;
grant insert on appointments  to anon;
