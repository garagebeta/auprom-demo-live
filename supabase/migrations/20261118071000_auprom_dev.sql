-- auprom_dev: สร้างตารางจากแบบ garage.json
-- ไม่ถูกโหลดโดยแอป (ไม่อยู่ใน migrations/ ที่รันอัตโนมัติ)
-- ใช้กับ schema ทดสอบเท่านั้น แอปที่อู่ใช้อยู่ไม่ได้อ่านไฟล์นี้

create schema if not exists auprom_dev;

create table if not exists auprom_dev.shops (
  shop_id uuid primary key,
  legacy_id text not null,
  unique (shop_id, legacy_id),
  owner_email text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1
);

create table if not exists auprom_dev.customers (
  shop_id uuid not null,
  legacy_id text not null,
  unique (shop_id, legacy_id),
  name text not null default '',
  phone text not null default '',
  line_id text not null default '',
  email text not null default '',
  address text not null default '',
  notes text not null default '',
  legacy jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (shop_id) references auprom_dev.shops (shop_id)
);

create table if not exists auprom_dev.vehicles (
  shop_id uuid not null,
  legacy_id text not null,
  unique (shop_id, legacy_id),
  plate text not null default '',
  brand text not null default '',
  model text not null default '',
  year text not null default '',
  color text not null default '',
  mileage text not null default '',
  customer_legacy_id text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (shop_id) references auprom_dev.shops (shop_id)
);

create table if not exists auprom_dev.jobs (
  shop_id uuid not null,
  legacy_id text not null,
  unique (shop_id, legacy_id),
  vehicle_legacy_id text not null default '',
  customer_legacy_id text not null default '',
  job_no text not null default '',
  duplicate_flag boolean not null default false,
  status text not null default '',
  quoted_price numeric not null default 0,
  discount numeric not null default 0,
  paid_amount numeric not null default 0,
  approved_amount numeric not null default 0,
  cost_parts numeric not null default 0,
  cost_labor numeric not null default 0,
  cost_other numeric not null default 0,
  created_by jsonb not null default '{}'::jsonb,
  updated_by jsonb not null default '{}'::jsonb,
  legacy jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (shop_id) references auprom_dev.shops (shop_id),
  foreign key (shop_id, vehicle_legacy_id) references auprom_dev.vehicles (shop_id, legacy_id)
);

create table if not exists auprom_dev.job_counters (
  shop_id uuid not null,
  legacy_id text not null,
  unique (shop_id, legacy_id),
  last_number integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (shop_id) references auprom_dev.shops (shop_id)
);

create table if not exists auprom_dev.media (
  shop_id uuid not null,
  legacy_id text not null,
  unique (shop_id, legacy_id),
  storage_path text not null default '',
  byte_size bigint,
  uploaded_at timestamptz,
  status text not null,
  legacy jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (shop_id) references auprom_dev.shops (shop_id),
  check (status in ('linked', 'orphan', 'local'))
);

create table if not exists auprom_dev.job_photos (
  shop_id uuid not null,
  legacy_id text not null,
  unique (shop_id, legacy_id),
  job_legacy_id text not null,
  media_legacy_id text,
  album text not null,
  position integer not null,
  legacy_ref text not null,
  flags jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (shop_id) references auprom_dev.shops (shop_id),
  foreign key (shop_id, job_legacy_id) references auprom_dev.jobs (shop_id, legacy_id)
);

create table if not exists auprom_dev.job_history (
  shop_id uuid not null,
  legacy_id text not null,
  unique (shop_id, legacy_id),
  job_legacy_id text not null default '',
  job_no text not null default '',
  at timestamptz,
  action text not null default '',
  source text not null default 'import',
  legacy jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (shop_id) references auprom_dev.shops (shop_id),
  check (source = 'import')
);

create table if not exists auprom_dev.shop_settings (
  shop_id uuid not null,
  legacy_id text not null,
  unique (shop_id, legacy_id),
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (shop_id) references auprom_dev.shops (shop_id)
);

create index if not exists auprom_dev_shops_shop_idx on auprom_dev.shops (shop_id);
create index if not exists auprom_dev_customers_shop_idx on auprom_dev.customers (shop_id);
create index if not exists auprom_dev_vehicles_shop_idx on auprom_dev.vehicles (shop_id);
create index if not exists auprom_dev_jobs_shop_idx on auprom_dev.jobs (shop_id);
create index if not exists auprom_dev_job_counters_shop_idx on auprom_dev.job_counters (shop_id);
create index if not exists auprom_dev_media_shop_idx on auprom_dev.media (shop_id);
create index if not exists auprom_dev_job_photos_shop_idx on auprom_dev.job_photos (shop_id);
create index if not exists auprom_dev_job_history_shop_idx on auprom_dev.job_history (shop_id);
create index if not exists auprom_dev_shop_settings_shop_idx on auprom_dev.shop_settings (shop_id);

alter table auprom_dev.shops enable row level security;
alter table auprom_dev.shops force row level security;
create policy deny_anon_authenticated on auprom_dev.shops
  for all to anon, authenticated
  using (false)
  with check (false);
alter table auprom_dev.customers enable row level security;
alter table auprom_dev.customers force row level security;
create policy deny_anon_authenticated on auprom_dev.customers
  for all to anon, authenticated
  using (false)
  with check (false);
alter table auprom_dev.vehicles enable row level security;
alter table auprom_dev.vehicles force row level security;
create policy deny_anon_authenticated on auprom_dev.vehicles
  for all to anon, authenticated
  using (false)
  with check (false);
alter table auprom_dev.jobs enable row level security;
alter table auprom_dev.jobs force row level security;
create policy deny_anon_authenticated on auprom_dev.jobs
  for all to anon, authenticated
  using (false)
  with check (false);
alter table auprom_dev.job_counters enable row level security;
alter table auprom_dev.job_counters force row level security;
create policy deny_anon_authenticated on auprom_dev.job_counters
  for all to anon, authenticated
  using (false)
  with check (false);
alter table auprom_dev.media enable row level security;
alter table auprom_dev.media force row level security;
create policy deny_anon_authenticated on auprom_dev.media
  for all to anon, authenticated
  using (false)
  with check (false);
alter table auprom_dev.job_photos enable row level security;
alter table auprom_dev.job_photos force row level security;
create policy deny_anon_authenticated on auprom_dev.job_photos
  for all to anon, authenticated
  using (false)
  with check (false);
alter table auprom_dev.job_history enable row level security;
alter table auprom_dev.job_history force row level security;
create policy deny_anon_authenticated on auprom_dev.job_history
  for all to anon, authenticated
  using (false)
  with check (false);
alter table auprom_dev.shop_settings enable row level security;
alter table auprom_dev.shop_settings force row level security;
create policy deny_anon_authenticated on auprom_dev.shop_settings
  for all to anon, authenticated
  using (false)
  with check (false);

revoke all on schema auprom_dev from public, anon, authenticated;
revoke all on all tables in schema auprom_dev from public, anon, authenticated;
grant usage on schema auprom_dev to service_role;
grant select, insert, update, delete on all tables in schema auprom_dev to service_role;
