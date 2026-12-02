-- SM BOX database (Supabase / Postgres). Run in Supabase: SQL Editor -> New query.
create extension if not exists "pgcrypto";

create table providers (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text, email text, phone text,
  created_at timestamptz default now()
);

-- create a provider profile automatically when someone signs up
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into providers (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', ''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

create table patients (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references providers(id) on delete cascade,
  full_name text not null,
  phone text,
  timezone text not null default 'UTC',
  notes text,
  created_at timestamptz default now()
);

create table devices (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references patients(id) on delete cascade,
  device_key text not null unique,
  name text default 'SM BOX',
  last_seen_at timestamptz,
  rssi int,
  created_at timestamptz default now()
);

create table medicines (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references patients(id) on delete cascade,
  name text not null,
  strength text,
  compartment smallint not null check (compartment between 1 and 8),
  unit_weight_g numeric(8,3) not null check (unit_weight_g > 0),  -- weight of ONE tablet/capsule
  current_units int,
  low_stock_threshold int not null default 5,
  low_stock_notified boolean not null default false,
  created_at timestamptz default now(),
  unique (patient_id, compartment)
);

create table schedules (
  id uuid primary key default gen_random_uuid(),
  medicine_id uuid not null references medicines(id) on delete cascade,
  time_of_day time not null,                       -- patient's local time
  dose_units smallint not null default 1 check (dose_units > 0),
  days_of_week smallint[] not null default '{1,2,3,4,5,6,7}',  -- 1 = Monday ... 7 = Sunday
  active boolean not null default true,
  created_at timestamptz default now()
);

create table intake_logs (
  id bigint generated always as identity primary key,
  schedule_id uuid not null references schedules(id) on delete cascade,
  medicine_id uuid not null references medicines(id) on delete cascade,
  patient_id uuid not null references patients(id) on delete cascade,
  due_at timestamptz not null,
  status text not null check (status in ('taken','partial','extra','missed')),
  expected_units int,
  measured_units numeric(6,2),
  weight_before_g numeric(8,2),
  weight_after_g numeric(8,2),
  taken_at timestamptz,
  created_at timestamptz default now(),
  unique (schedule_id, due_at)
);
create index on intake_logs (patient_id, due_at desc);

create table notifications (
  id bigint generated always as identity primary key,
  provider_id uuid not null references providers(id) on delete cascade,
  patient_id uuid references patients(id) on delete cascade,
  level text not null default 'info' check (level in ('info','alert')),
  message text not null,
  read boolean not null default false,
  created_at timestamptz default now()
);

-- Row level security: a provider only sees their own patients' data.
-- (The PHP API uses the service key, which bypasses these rules.)
alter table providers     enable row level security;
alter table patients      enable row level security;
alter table devices       enable row level security;
alter table medicines     enable row level security;
alter table schedules     enable row level security;
alter table intake_logs   enable row level security;
alter table notifications enable row level security;

create or replace function owns_patient(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from patients where id = pid and provider_id = auth.uid());
$$;

create policy "own profile"  on providers for all using (id = auth.uid()) with check (id = auth.uid());
create policy "own patients" on patients  for all using (provider_id = auth.uid()) with check (provider_id = auth.uid());
create policy "own devices"  on devices   for all using (owns_patient(patient_id)) with check (owns_patient(patient_id));
create policy "own medicines" on medicines for all using (owns_patient(patient_id)) with check (owns_patient(patient_id));
create policy "own schedules" on schedules for all
  using (exists (select 1 from medicines m where m.id = medicine_id and owns_patient(m.patient_id)))
  with check (exists (select 1 from medicines m where m.id = medicine_id and owns_patient(m.patient_id)));
create policy "own logs" on intake_logs for select using (owns_patient(patient_id));
create policy "own notifications" on notifications for all using (provider_id = auth.uid()) with check (provider_id = auth.uid());

-- live alerts in the dashboard
alter publication supabase_realtime add table notifications;
