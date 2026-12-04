-- auprom_mt_test: โครงสร้างหลายอู่ (multi-tenant) ของอู่พร้อม — ทุกตารางมี garage_id
-- สร้างจาก supabase/templates/auprom_mt.sql.tpl ด้วย scripts/gen-schema-mt.sh (อย่าแก้ไฟล์นี้ตรง ๆ)
-- ไฟล์ชุด prod / dev / test สร้างจาก template เดียวกัน ต่างกันที่ชื่อ schema เท่านั้น (ดู scripts/gen-schema-mt.sh)
--
-- ห้ามรันกับฐานจริงจนกว่าเจ้าของอนุมัติ (docs/multi-tenant-design.md)
-- schema ใหม่แยกขาด ไม่แตะ auprom / auprom_dev / public / storage / auth
-- รันซ้ำได้ (idempotent) ทั้งไฟล์อยู่ใน transaction เดียว
--
-- หลักการ
--  * ทุกตาราง (ยกเว้น app_users ซึ่งเป็นตัวตนกลางของคน ๆ เดียวที่อยู่ได้หลายอู่) มี garage_id not null
--  * PK ของทุกตารางลูกเป็น (garage_id, <id>) และ FK ทุกเส้นเป็นแบบผสม (garage_id, ...) จึงอ้างข้ามอู่ไม่ได้
--  * ตารางที่ผูกสาขามี branch_id และ FK (garage_id, branch_id, ...) จึงอ้างข้ามสาขาไม่ได้
--  * ห้ามเปลี่ยน garage_id ของแถว (trigger) ย้ายข้อมูลข้ามอู่ต้องทำผ่าน export/import เท่านั้น
--  * RLS: เห็น/แก้ได้เฉพาะอู่ที่ตัวเองเป็นสมาชิก และต้องตรงกับ "อู่ที่เลือกอยู่" (active garage) เท่านั้น

begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local client_min_messages = warning;

do $guard$
declare r text; missing text[] := '{}';
begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select 1 from pg_roles where rolname = r) then missing := missing || ('role ' || r); end if;
  end loop;
  if array_length(missing, 1) > 0 then
    raise exception 'auprom_mt_test abort: ขาด %', array_to_string(missing, ', ');
  end if;
  if 'auprom_mt_test' in ('public', 'auprom', 'auprom_dev', 'auth', 'storage') then
    raise exception 'auprom_mt_test abort: ห้ามใช้ชื่อ schema นี้';
  end if;
end
$guard$;

create schema if not exists auprom_mt_test;

-- ───────── ฟังก์ชันพื้นฐาน ─────────
create or replace function auprom_mt_test.touch_row() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if (to_jsonb(new) - 'updated_at' - 'version') is distinct from (to_jsonb(old) - 'updated_at' - 'version') then
    new.updated_at := now();
    new.version := old.version + 1;
  end if;
  return new;
end $$;

create or replace function auprom_mt_test.forbid_garage_change() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if new.garage_id is distinct from old.garage_id then
    raise exception 'ห้ามย้ายแถวข้ามอู่ (garage_id % -> %) บนตาราง %', old.garage_id, new.garage_id, tg_table_name
      using errcode = '42501';
  end if;
  return new;
end $$;

-- ───────── ตัวตนกลาง ─────────
create table if not exists auprom_mt_test.app_users (
  user_id      uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,                       -- id จาก Supabase Auth (auth.users.id) ว่างได้ถ้ายังไม่เคยล็อกอิน (เชิญไว้)
  email        text not null unique,
  display_name text not null default '',
  disabled_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  version      integer not null default 1,
  constraint app_users_email_lower check (email = lower(btrim(email)) and email like '%_@_%')
);

-- ───────── อู่ (tenant) และสาขา ─────────
create table if not exists auprom_mt_test.garages (
  garage_id         uuid primary key default gen_random_uuid(),
  slug              text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  name              text not null check (btrim(name) <> ''),
  phone             text not null default '',
  address           text not null default '',
  tax_id            text not null default '',
  owner_user_id     uuid references auprom_mt_test.app_users (user_id),
  legacy_owner_key  text unique,                  -- ownerKey ของ garage.json เดิม (email:<อีเมล>) ใช้ตอนย้ายข้อมูล
  status            text not null default 'active' check (status in ('active', 'suspended', 'closed')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  version           integer not null default 1
);

create table if not exists auprom_mt_test.branches (
  garage_id   uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  branch_id   uuid not null default gen_random_uuid(),
  code        text not null check (code ~ '^[A-Z0-9]{1,8}$'),     -- ใช้เป็น prefix เลขเอกสาร
  name        text not null check (btrim(name) <> ''),
  print_label text not null default '',                          -- ข้อความ "สาขา" บนเอกสารภาษี (เดิม shop.docs.branch)
  phone       text not null default '',
  address     text not null default '',
  is_main     boolean not null default false,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     integer not null default 1,
  primary key (garage_id, branch_id),
  unique (branch_id)
);
create unique index if not exists auprom_mt_test_branches_code_uniq on auprom_mt_test.branches (garage_id, code);
create unique index if not exists auprom_mt_test_branches_one_main on auprom_mt_test.branches (garage_id) where is_main;

-- สิทธิ์ของผู้ใช้ต่ออู่ (และต่อสาขา ถ้า branch_id ไม่ว่าง; ว่าง = ทุกสาขาของอู่นั้น)
-- viewer = อ่านอย่างเดียวจริง (RLS + server)  mechanic/contractor = เห็นเฉพาะใบงานที่ได้รับมอบหมาย (RLS)
create table if not exists auprom_mt_test.memberships (
  garage_id     uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  membership_id uuid not null default gen_random_uuid(),
  user_id       uuid not null references auprom_mt_test.app_users (user_id) on delete cascade,
  branch_id     uuid,
  role          text not null check (role in ('owner','manager','creator','accountant','advisor','qc_inspector','mechanic','contractor','viewer')),
  active        boolean not null default true,
  invited_by    uuid references auprom_mt_test.app_users (user_id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  version       integer not null default 1,
  primary key (garage_id, membership_id),
  foreign key (garage_id, branch_id) references auprom_mt_test.branches (garage_id, branch_id) on delete cascade,
  constraint memberships_owner_garage_wide check (role <> 'owner' or branch_id is null)
);
create unique index if not exists auprom_mt_test_memberships_uniq
  on auprom_mt_test.memberships (garage_id, user_id, role, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists auprom_mt_test_memberships_user_idx on auprom_mt_test.memberships (user_id) where active;

-- รายชื่อพนักงาน (เดิมเป็น list ชื่อใน shop) ผูกบัญชีผู้ใช้ได้ภายหลังผ่าน user_id
create table if not exists auprom_mt_test.staff (
  garage_id    uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  staff_id     uuid not null default gen_random_uuid(),
  branch_id    uuid,
  display_name text not null check (btrim(display_name) <> ''),
  roles        text[] not null default '{}' check (roles <@ array['owner','manager','creator','accountant','advisor','qc_inspector','mechanic','contractor','viewer']::text[]),
  user_id      uuid references auprom_mt_test.app_users (user_id) on delete set null,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  version      integer not null default 1,
  primary key (garage_id, staff_id),
  foreign key (garage_id, branch_id) references auprom_mt_test.branches (garage_id, branch_id) on delete set null (branch_id)
);
create unique index if not exists auprom_mt_test_staff_name_uniq on auprom_mt_test.staff (garage_id, lower(btrim(display_name)));
create unique index if not exists auprom_mt_test_staff_user_uniq on auprom_mt_test.staff (garage_id, user_id) where user_id is not null;

-- ───────── ตั้งค่าอู่ / รายการอ้างอิง ─────────
create table if not exists auprom_mt_test.garage_settings (
  garage_id        uuid primary key references auprom_mt_test.garages (garage_id) on delete cascade,
  doc_settings     jsonb not null default '{}'::jsonb,  -- taxId, lineId, email, bankAccounts, intakeTerms (หัวเอกสารพิมพ์)
  repair_qc        text[] not null default '{}',
  pre_qc           text[] not null default '{}',
  updated_at       timestamptz not null default now(),
  version          integer not null default 1
);

-- การแจ้งเตือน: ระดับอู่ (user_id ว่าง) หรือรายคน
create table if not exists auprom_mt_test.notification_settings (
  garage_id          uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  setting_id         uuid not null default gen_random_uuid(),
  user_id            uuid references auprom_mt_test.app_users (user_id) on delete cascade,
  alert_lead_days    integer not null default 1 check (alert_lead_days between 0 and 30),
  browser_notify     boolean not null default false,
  show_qc_bell       boolean not null default true,
  dismissed_alerts   text[] not null default '{}',
  updated_at         timestamptz not null default now(),
  version            integer not null default 1,
  primary key (garage_id, setting_id)
);
create unique index if not exists auprom_mt_test_notification_settings_uniq
  on auprom_mt_test.notification_settings (garage_id, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table if not exists auprom_mt_test.insurers (
  garage_id  uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  insurer_id uuid not null default gen_random_uuid(),
  name       text not null check (btrim(name) <> ''),
  position   integer not null default 0,
  active     boolean not null default true,
  primary key (garage_id, insurer_id)
);
create unique index if not exists auprom_mt_test_insurers_uniq on auprom_mt_test.insurers (garage_id, lower(btrim(name)));

create table if not exists auprom_mt_test.car_brands (
  garage_id uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  brand_id  uuid not null default gen_random_uuid(),
  name      text not null check (btrim(name) <> ''),
  position  integer not null default 0,
  primary key (garage_id, brand_id)
);
create unique index if not exists auprom_mt_test_car_brands_uniq on auprom_mt_test.car_brands (garage_id, lower(btrim(name)));

create table if not exists auprom_mt_test.part_catalog (
  garage_id uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  part_id   uuid not null default gen_random_uuid(),
  name      text not null check (btrim(name) <> ''),
  position  integer not null default 0,
  primary key (garage_id, part_id)
);
create unique index if not exists auprom_mt_test_part_catalog_uniq on auprom_mt_test.part_catalog (garage_id, lower(btrim(name)));

-- ───────── ลูกค้า รถ บัญชีดำ (ใช้ร่วมทุกสาขาของอู่เดียวกัน) ─────────
create table if not exists auprom_mt_test.customers (
  garage_id   uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  customer_id uuid not null default gen_random_uuid(),
  legacy_id   text,
  name        text not null default '',
  phone       text not null default '',
  line_id     text not null default '',
  email       text not null default '',
  address     text not null default '',
  tax_id      text not null default '',
  notes       text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     integer not null default 1,
  primary key (garage_id, customer_id)
);
create unique index if not exists auprom_mt_test_customers_legacy_uniq on auprom_mt_test.customers (garage_id, legacy_id) where legacy_id is not null;
create index if not exists auprom_mt_test_customers_phone_idx on auprom_mt_test.customers (garage_id, phone) where phone <> '';

create table if not exists auprom_mt_test.vehicles (
  garage_id   uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  vehicle_id  uuid not null default gen_random_uuid(),
  customer_id uuid,
  plate       text not null default '',
  plate_key   text generated always as (upper(regexp_replace(plate, '[\s\-\.]', '', 'g'))) stored,
  province    text not null default '',
  brand       text not null default '',
  model       text not null default '',
  variant     text not null default '',
  year        text not null default '',
  color       text not null default '',
  vin         text not null default '',
  engine_no   text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  version     integer not null default 1,
  primary key (garage_id, vehicle_id),
  foreign key (garage_id, customer_id) references auprom_mt_test.customers (garage_id, customer_id) on delete set null (customer_id)
);
create unique index if not exists auprom_mt_test_vehicles_plate_uniq on auprom_mt_test.vehicles (garage_id, plate_key) where plate_key <> '';

create table if not exists auprom_mt_test.blacklist_entries (
  garage_id  uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  entry_id   uuid not null default gen_random_uuid(),
  legacy_id  text,
  name       text not null default '',
  phone      text not null default '',
  plate      text not null default '',
  notes      text not null default '',
  created_at timestamptz not null default now(),
  primary key (garage_id, entry_id)
);

-- ───────── ใบงาน (ผูกสาขา) ─────────
create table if not exists auprom_mt_test.job_counters (
  garage_id   uuid not null,
  branch_id   uuid not null,
  doc_type    text not null check (doc_type in ('job','intake','invoice','quote','job_sheet','receipt')),
  prefix      text not null,                     -- เช่น OP-2612- (เลขรัน reset ตาม prefix)
  last_number integer not null default 0 check (last_number >= 0),
  updated_at  timestamptz not null default now(),
  version     integer not null default 1,
  primary key (garage_id, branch_id, doc_type, prefix),
  foreign key (garage_id, branch_id) references auprom_mt_test.branches (garage_id, branch_id) on delete cascade
);

create table if not exists auprom_mt_test.jobs (
  garage_id        uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  branch_id        uuid not null,
  job_id           uuid not null default gen_random_uuid(),
  legacy_id        text,
  job_no           text not null default '',
  duplicate_flag   boolean not null default false,   -- เลขซ้ำจากข้อมูลเดิม ยกเว้นจาก unique จนกว่าจะแก้
  customer_id      uuid,
  vehicle_id       uuid,
  plate            text not null default '',          -- สำเนาตอนรับรถ (รถเปลี่ยนป้ายภายหลังได้)
  job_type         text not null default 'cash' check (job_type in ('cash','insurance')),
  status           text not null default 'received' check (status in ('queued','received','inspecting','waiting_parts','repairing','qc','ready','delivered','recovered','cancelled')),
  mileage          text not null default '',
  insurance_company text not null default '',
  claim_number     text not null default '',
  received_at      timestamptz,
  appointment_at   text not null default '',
  promised_at      text not null default '',
  delivered_at     text not null default '',
  advisor_name     text not null default '',
  mechanic_name    text not null default '',
  notes            text not null default '',
  qc_status        text not null default 'pending' check (qc_status in ('pending','checking','passed','rework')),
  qc_by            text not null default '',
  qc_at            text not null default '',
  qc_notes         text not null default '',
  qc_entered_at    text not null default '',
  cost_parts       numeric(14,2) not null default 0,
  cost_labor       numeric(14,2) not null default 0,
  cost_other       numeric(14,2) not null default 0,
  cost_other_note  text not null default '',
  quoted_price     numeric(14,2) not null default 0,
  discount         numeric(14,2) not null default 0,
  paid_amount      numeric(14,2) not null default 0,
  approved_amount  numeric(14,2) not null default 0,
  paid_at          text not null default '',
  approved_at      text not null default '',
  money_pay_status text not null default '' check (money_pay_status in ('','due','paid','partial')),
  money_note       text not null default '',
  intake           jsonb not null default '{}'::jsonb,   -- ข้อมูลใบรับรถ (JobIntakeInfo)
  created_by       jsonb,
  updated_by       jsonb,
  extra            jsonb not null default '{}'::jsonb,   -- ฟิลด์เดิมที่ยังไม่มีคอลัมน์ (drive, emcs import/tombstones ฯลฯ)
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  version          integer not null default 1,
  primary key (garage_id, job_id),
  unique (garage_id, branch_id, job_id),
  foreign key (garage_id, branch_id) references auprom_mt_test.branches (garage_id, branch_id),
  foreign key (garage_id, customer_id) references auprom_mt_test.customers (garage_id, customer_id),
  foreign key (garage_id, vehicle_id) references auprom_mt_test.vehicles (garage_id, vehicle_id)
);
create unique index if not exists auprom_mt_test_jobs_no_per_branch on auprom_mt_test.jobs (garage_id, branch_id, job_no) where job_no <> '' and not duplicate_flag;
create unique index if not exists auprom_mt_test_jobs_legacy_uniq on auprom_mt_test.jobs (garage_id, legacy_id) where legacy_id is not null;
create index if not exists auprom_mt_test_jobs_status_idx on auprom_mt_test.jobs (garage_id, branch_id, status);
create index if not exists auprom_mt_test_jobs_customer_idx on auprom_mt_test.jobs (garage_id, customer_id);
create index if not exists auprom_mt_test_jobs_vehicle_idx on auprom_mt_test.jobs (garage_id, vehicle_id);

-- ผู้รับผิดชอบใบงาน (ใช้กับ RLS ของช่าง/ผู้รับเหมา: เห็นเฉพาะงานที่มีชื่อตัวเอง)
create table if not exists auprom_mt_test.job_assignments (
  garage_id     uuid not null,
  branch_id     uuid not null,
  job_id        uuid not null,
  assignment_id uuid not null default gen_random_uuid(),
  staff_id      uuid not null,
  duty          text not null check (duty in ('advisor','mechanic','labor','qc')),
  primary key (garage_id, assignment_id),
  unique (garage_id, job_id, staff_id, duty),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade,
  foreign key (garage_id, staff_id) references auprom_mt_test.staff (garage_id, staff_id) on delete cascade
);
create index if not exists auprom_mt_test_job_assignments_staff_idx on auprom_mt_test.job_assignments (garage_id, staff_id);

create table if not exists auprom_mt_test.job_work_lines (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  line_id   uuid not null default gen_random_uuid(),
  legacy_id text,
  position  integer not null default 0,
  text      text not null default '',
  primary key (garage_id, line_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);

create table if not exists auprom_mt_test.claims (
  garage_id        uuid not null,
  branch_id        uuid not null,
  job_id           uuid not null,
  claim_id         uuid not null default gen_random_uuid(),
  legacy_id        text,
  title            text not null default '',
  claim_no         text not null default '',
  insurance_company text not null default '',
  source           text not null default '' check (source in ('','emcs')),
  payment_status   text not null default 'priced' check (payment_status in ('priced','claimed','paid')),
  damage_level     text not null default '' check (damage_level in ('','A','B','C','D')),
  cost_parts       numeric(14,2) not null default 0,
  cost_labor       numeric(14,2) not null default 0,
  cost_other       numeric(14,2) not null default 0,
  cost_other_note  text not null default '',
  quoted_price     numeric(14,2) not null default 0,
  discount         numeric(14,2) not null default 0,
  paid_amount      numeric(14,2) not null default 0,
  payment_due_at   text not null default '',
  paid_at          text not null default '',
  approved_at      text not null default '',
  notes            text not null default '',
  parts            jsonb not null default '[]'::jsonb,   -- ClaimPart[] (area/severity)
  emcs             jsonb not null default '{}'::jsonb,   -- ฟิลด์ EMCS (eclaimNo, policyNo, lumps, printedTotals ...)
  comments         jsonb not null default '[]'::jsonb,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  version          integer not null default 1,
  primary key (garage_id, claim_id),
  unique (garage_id, branch_id, claim_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);
create index if not exists auprom_mt_test_claims_job_idx on auprom_mt_test.claims (garage_id, job_id);
create index if not exists auprom_mt_test_claims_no_idx on auprom_mt_test.claims (garage_id, claim_no) where claim_no <> '';

create table if not exists auprom_mt_test.claim_lines (
  garage_id      uuid not null,
  branch_id      uuid not null,
  claim_id       uuid not null,
  line_id        uuid not null default gen_random_uuid(),
  legacy_id      text,
  kind           text not null check (kind in ('labor','part','other')),
  line_no        integer not null default 0,
  part_no        text not null default '',
  item           text not null default '',
  qty            numeric(12,3) not null default 0,
  full_price     numeric(14,2) not null default 0,
  quoted_grade   text not null default '',
  quoted         numeric(14,2) not null default 0,
  approved_grade text not null default '',
  approved       numeric(14,2) not null default 0,
  discount_pct   numeric(6,2) not null default 0,
  supplier       text not null default '',
  round          text not null default '',
  status         text not null default '',
  primary key (garage_id, line_id),
  foreign key (garage_id, branch_id, claim_id) references auprom_mt_test.claims (garage_id, branch_id, claim_id) on update cascade on delete cascade
);

create table if not exists auprom_mt_test.job_damages (
  garage_id        uuid not null, branch_id uuid not null, job_id uuid not null,
  damage_id        uuid not null default gen_random_uuid(),
  legacy_id        text,
  claim_id         uuid,
  area             text not null default '',
  area_custom      text not null default '',
  description      text not null default '',
  severity         text check (severity in ('A','B','C','D')),
  supply_shop      boolean not null default false,
  supply_insurance boolean not null default false,
  part_cost        numeric(14,2) not null default 0,
  bill_kind        text not null default '' check (bill_kind in ('','labor','part')),
  position         integer not null default 0,
  primary key (garage_id, damage_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade,
  foreign key (garage_id, claim_id) references auprom_mt_test.claims (garage_id, claim_id) on delete set null (claim_id)
);

create table if not exists auprom_mt_test.job_labor_lines (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  line_id   uuid not null default gen_random_uuid(),
  dept      text not null check (dept in ('knock','putty','paint','polish','contract')),
  amount    numeric(14,2) not null default 0,
  days      numeric(8,2) not null default 0,
  names     text[] not null default '{}',
  position  integer not null default 0,
  primary key (garage_id, line_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);

-- partLines (อะไหล่) และ cashLines (งานเงินสดแปะบนใบประกัน)
create table if not exists auprom_mt_test.job_part_lines (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  line_id   uuid not null default gen_random_uuid(),
  legacy_id text,
  list      text not null check (list in ('part','cash')),
  name      text not null default '',
  approved  numeric(14,2) not null default 0,
  bought    numeric(14,2) not null default 0,
  kind      text not null default '' check (kind in ('','labor','part')),
  position  integer not null default 0,
  primary key (garage_id, line_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);

create table if not exists auprom_mt_test.job_qc_items (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  item_id   uuid not null default gen_random_uuid(),
  phase     text not null check (phase in ('pre','repair')),
  label     text not null default '',
  result    text not null default 'pending' check (result in ('pending','ok','fail')),
  note      text not null default '',
  position  integer not null default 0,
  primary key (garage_id, item_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);

-- เงินนัดชำระ (installments) และรายการเงินอื่น (charges / extras / oldDamages)
create table if not exists auprom_mt_test.job_installments (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  installment_id uuid not null default gen_random_uuid(),
  amount    numeric(14,2) not null default 0,
  due_at    text not null default '',
  paid_at   text not null default '',
  note      text not null default '',
  position  integer not null default 0,
  primary key (garage_id, installment_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);

create table if not exists auprom_mt_test.job_money_notes (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  note_id   uuid not null default gen_random_uuid(),
  claim_id  uuid,
  category  text not null check (category in ('charge','extra','old_damage')),
  label     text not null default '',
  amount    numeric(14,2) not null default 0,
  collected_at text not null default '',
  position  integer not null default 0,
  primary key (garage_id, note_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade,
  foreign key (garage_id, claim_id) references auprom_mt_test.claims (garage_id, claim_id) on delete cascade
);

-- ไฟล์/รูป: ตัวไฟล์อยู่ Storage ใต้ garages/<garage_id>/ เท่านั้น (บังคับด้วย check)
create table if not exists auprom_mt_test.media (
  garage_id    uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  media_id     uuid not null default gen_random_uuid(),
  legacy_ref   text,
  storage_path text not null,
  mime         text not null default '',
  bytes        bigint,
  created_at   timestamptz not null default now(),
  primary key (garage_id, media_id),
  constraint media_path_in_garage check (storage_path like 'garages/' || garage_id::text || '/%' and storage_path not like '%..%')
);
create unique index if not exists auprom_mt_test_media_legacy_uniq on auprom_mt_test.media (garage_id, legacy_ref) where legacy_ref is not null;

create table if not exists auprom_mt_test.job_photos (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  photo_id  uuid not null default gen_random_uuid(),
  album     text not null check (album in ('intake','after','parts','damage','claim')),
  damage_id uuid,
  claim_id  uuid,
  media_id  uuid,
  ref       text not null default '',               -- ค่าเดิม (media:<id> หรือ URL) เก็บไว้ระหว่างย้าย
  position  integer not null default 0,
  primary key (garage_id, photo_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade,
  foreign key (garage_id, damage_id) references auprom_mt_test.job_damages (garage_id, damage_id) on delete cascade,
  foreign key (garage_id, claim_id) references auprom_mt_test.claims (garage_id, claim_id) on delete cascade,
  foreign key (garage_id, media_id) references auprom_mt_test.media (garage_id, media_id) on delete set null (media_id)
);

create table if not exists auprom_mt_test.job_documents (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  document_id uuid not null default gen_random_uuid(),
  legacy_id text,
  kind      text not null default 'other' check (kind in ('registration','insurance_policy','price_sheet','requisition','parts_list','damage_quote','other')),
  name      text not null default '',
  mime      text not null default '',
  media_id  uuid,
  ref       text not null default '',
  created_at timestamptz not null default now(),
  primary key (garage_id, document_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade,
  foreign key (garage_id, media_id) references auprom_mt_test.media (garage_id, media_id) on delete set null (media_id)
);

-- เอกสารพิมพ์ 4 แบบของใบงาน: ใบรับรถ ใบแจ้งหนี้ ใบเสนอราคา ใบ Job (เลขเอกสารห้ามซ้ำในสาขาเดียวกัน)
create table if not exists auprom_mt_test.job_print_docs (
  garage_id  uuid not null, branch_id uuid not null, job_id uuid not null,
  print_doc_id uuid not null default gen_random_uuid(),
  doc_type   text not null check (doc_type in ('intake','invoice','quote','job_sheet')),
  doc_key    text not null default '',              -- ผู้รับวางบิล/รายการ เช่น customer, insurer:<claim>, extra:<id>
  doc_no     text not null default '',
  title      text not null default '',
  issued_at  text not null default '',
  hidden     boolean not null default false,
  data       jsonb not null default '{}'::jsonb,     -- หัวเอกสาร/รายการ (JobInvoiceDoc, JobQuote ...)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version    integer not null default 1,
  primary key (garage_id, print_doc_id),
  unique (garage_id, job_id, doc_type, doc_key),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);
create unique index if not exists auprom_mt_test_job_print_docs_no_uniq on auprom_mt_test.job_print_docs (garage_id, branch_id, doc_type, doc_no) where doc_no <> '';

-- ───────── เงิน (ผูกสาขา) ─────────
-- direction: refund/expense = เงินออก (out) ที่เหลือ = เงินเข้า (in)
create table if not exists auprom_mt_test.payments (
  garage_id  uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  branch_id  uuid not null,
  payment_id uuid not null default gen_random_uuid(),
  job_id     uuid,
  claim_id   uuid,
  direction  text not null default 'in' check (direction in ('in','out')),
  kind       text not null default 'full' check (kind in ('deposit','installment','full','claim_payout','refund','expense')),
  method     text not null default 'cash' check (method in ('cash','transfer','card','cheque','other')),
  amount     numeric(14,2) not null check (amount > 0),
  paid_at    timestamptz not null default now(),
  note       text not null default '',
  recorded_by uuid references auprom_mt_test.app_users (user_id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version    integer not null default 1,
  primary key (garage_id, payment_id),
  foreign key (garage_id, branch_id) references auprom_mt_test.branches (garage_id, branch_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_test.jobs (garage_id, branch_id, job_id) on update cascade,
  foreign key (garage_id, branch_id, claim_id) references auprom_mt_test.claims (garage_id, branch_id, claim_id) on update cascade,
  constraint payments_direction_kind check ((kind in ('refund','expense')) = (direction = 'out')),
  constraint payments_claim_needs_job check (claim_id is null or job_id is not null)
);
create index if not exists auprom_mt_test_payments_day_idx on auprom_mt_test.payments (garage_id, branch_id, paid_at);

create table if not exists auprom_mt_test.cash_closings (
  garage_id  uuid not null,
  branch_id  uuid not null,
  closing_id uuid not null default gen_random_uuid(),
  day        date not null,
  opening_amount numeric(14,2) not null default 0,
  counted_amount numeric(14,2),
  note       text not null default '',
  closed_by  uuid references auprom_mt_test.app_users (user_id),
  closed_at  timestamptz,
  updated_at timestamptz not null default now(),
  version    integer not null default 1,
  primary key (garage_id, closing_id),
  unique (garage_id, branch_id, day),
  foreign key (garage_id, branch_id) references auprom_mt_test.branches (garage_id, branch_id) on delete cascade
);

-- ───────── สต็อก (ผูกสาขา) ─────────
create table if not exists auprom_mt_test.stock_items (
  garage_id uuid not null,
  branch_id uuid not null,
  item_id   uuid not null default gen_random_uuid(),
  legacy_id text,
  name      text not null check (btrim(name) <> ''),
  sku       text not null default '',
  unit      text not null default '',
  qty       numeric(12,3) not null default 0,
  min_qty   numeric(12,3) not null default 0,
  cost      numeric(14,2) not null default 0,
  location  text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version   integer not null default 1,
  primary key (garage_id, item_id),
  unique (garage_id, branch_id, item_id),
  foreign key (garage_id, branch_id) references auprom_mt_test.branches (garage_id, branch_id) on delete cascade
);
create unique index if not exists auprom_mt_test_stock_items_sku_uniq on auprom_mt_test.stock_items (garage_id, branch_id, lower(sku)) where sku <> '';
create unique index if not exists auprom_mt_test_stock_items_legacy_uniq on auprom_mt_test.stock_items (garage_id, legacy_id) where legacy_id is not null;

-- kind in/out: qty > 0 ; adjust: qty >= 0 คือ "ยอดคงเหลือใหม่"
create table if not exists auprom_mt_test.stock_moves (
  garage_id uuid not null,
  branch_id uuid not null,
  move_id   uuid not null default gen_random_uuid(),
  legacy_id text,
  item_id   uuid not null,
  kind      text not null check (kind in ('in','out','adjust')),
  qty       numeric(12,3) not null,
  unit_cost numeric(14,2) not null default 0,
  job_id    uuid,
  legacy_job_id text not null default '',
  plate     text not null default '',
  note      text not null default '',
  at        timestamptz not null default now(),
  recorded_by uuid references auprom_mt_test.app_users (user_id),
  primary key (garage_id, move_id),
  foreign key (garage_id, branch_id, item_id) references auprom_mt_test.stock_items (garage_id, branch_id, item_id) on delete cascade,
  -- ใบงานอยู่สาขาอื่นได้ (ยืมอะไหล่ข้ามสาขา) แต่ต้องเป็นอู่เดียวกัน
  foreign key (garage_id, job_id) references auprom_mt_test.jobs (garage_id, job_id) on delete set null (job_id),
  constraint stock_moves_qty check ((kind = 'adjust' and qty >= 0) or (kind <> 'adjust' and qty > 0))
);
create index if not exists auprom_mt_test_stock_moves_item_idx on auprom_mt_test.stock_moves (garage_id, item_id, at);

-- ───────── ประวัติ / audit / อุปกรณ์ / การ import ─────────
create table if not exists auprom_mt_test.job_history (
  garage_id  uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  entry_id   uuid not null default gen_random_uuid(),
  legacy_id  text,
  branch_id  uuid,
  job_id     uuid,
  job_no     text not null default '',
  plate      text not null default '',
  action     text not null default '',
  actor      jsonb not null default '{}'::jsonb,
  advisor    text not null default '',
  crew       text[] not null default '{}',
  created_by_name text not null default '',
  changes    jsonb not null default '[]'::jsonb,
  at         timestamptz not null default now(),
  primary key (garage_id, entry_id),
  foreign key (garage_id, job_id) references auprom_mt_test.jobs (garage_id, job_id) on delete set null (job_id),
  foreign key (garage_id, branch_id) references auprom_mt_test.branches (garage_id, branch_id) on delete set null (branch_id)
);
create index if not exists auprom_mt_test_job_history_at_idx on auprom_mt_test.job_history (garage_id, at desc);

create table if not exists auprom_mt_test.audit_log (
  garage_id  uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  audit_id   bigint generated always as identity,
  table_name text not null,
  action     text not null check (action in ('insert','update','delete')),
  row_key    jsonb not null,
  changed    jsonb,
  actor_user_id uuid,
  at         timestamptz not null default now(),
  primary key (garage_id, audit_id)
);

create table if not exists auprom_mt_test.device_seats (
  garage_id  uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  seat_id    uuid not null default gen_random_uuid(),
  device_id  text not null,
  staff_name text not null default '',
  nick       text not null default '',
  ip         text not null default '',
  at         timestamptz not null default now(),
  primary key (garage_id, seat_id),
  unique (garage_id, device_id)
);

create table if not exists auprom_mt_test.import_batches (
  garage_id        uuid not null references auprom_mt_test.garages (garage_id) on delete cascade,
  batch_id         uuid not null default gen_random_uuid(),
  source_owner_key text not null default '',
  created_garage   boolean not null default true,
  counts           jsonb not null default '{}'::jsonb,
  imported_at      timestamptz not null default now(),
  primary key (garage_id, batch_id),
  unique (batch_id)
);

-- ───────── ตัวตนผู้เรียก และอู่ที่เลือกอยู่ (active garage) ─────────
-- ผู้ใช้: request.jwt.claims ->> 'sub' (Supabase Auth ตั้งให้ทุกคำขอ) จับคู่กับ app_users.auth_user_id
-- อู่ที่เลือก: app.garage_id (เซิร์ฟเวอร์ตั้งด้วย set_config(..., true) ในแต่ละ transaction)
--              หรือ header x-garage-id (เมื่อเรียกผ่าน PostgREST) — ปลอมได้แต่ไม่มีผล ถ้าไม่ได้เป็นสมาชิกอู่นั้น
-- ไม่มีอู่ที่เลือก = มองไม่เห็นข้อมูลอู่ใดเลย (fail-closed) ยกเว้นรายการอู่/สิทธิ์ของตัวเอง (ใช้ทำหน้าเลือกอู่)
create or replace function auprom_mt_test.current_user_id() returns uuid
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_test as $$
declare sub text; uid uuid;
begin
  sub := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub';
  if sub is null or sub = '' then return null; end if;
  select u.user_id into uid from auprom_mt_test.app_users u where u.auth_user_id = sub::uuid and u.disabled_at is null;
  return uid;
exception when others then
  return null;
end $$;

create or replace function auprom_mt_test.active_garage_id() returns uuid
language plpgsql stable set search_path = pg_catalog as $$
declare v text;
begin
  v := nullif(current_setting('app.garage_id', true), '');
  if v is null then
    v := nullif(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-garage-id', '');
  end if;
  return v::uuid;
exception when others then
  return null;
end $$;

-- สมาชิกที่ใช้งานได้ของอู่ g ที่เลือกอยู่, มีบทบาทใน roles, ครอบคลุมสาขา b (b ว่าง = ตารางระดับอู่)
create or replace function auprom_mt_test.has_access(g uuid, b uuid, roles text[]) returns boolean
language sql stable security definer set search_path = pg_catalog, auprom_mt_test as $$
  select g is not null
     and g = auprom_mt_test.active_garage_id()
     and exists (
       select 1
       from auprom_mt_test.memberships m
       join auprom_mt_test.garages ga on ga.garage_id = m.garage_id and ga.status = 'active'
       where m.garage_id = g
         and m.active
         and m.user_id = auprom_mt_test.current_user_id()
         and (b is null or m.branch_id is null or m.branch_id = b)
         and m.role = any (roles))
$$;

-- อ่านใบงาน: บทบาทปกติเห็นทุกงานของสาขาที่มีสิทธิ์ ส่วนช่าง/ผู้รับเหมาเห็นเฉพาะงานที่มอบหมายให้ตัวเอง
create or replace function auprom_mt_test.has_job_read(g uuid, b uuid, j uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, auprom_mt_test as $$
  select auprom_mt_test.has_access(g, b, array['owner','manager','creator','accountant','advisor','qc_inspector','viewer'])
      or (auprom_mt_test.has_access(g, b, array['mechanic','contractor'])
          and exists (
            select 1 from auprom_mt_test.job_assignments a
            join auprom_mt_test.staff s on s.garage_id = a.garage_id and s.staff_id = a.staff_id
            where a.garage_id = g and a.job_id = j and s.user_id = auprom_mt_test.current_user_id() and s.active))
$$;

create or replace function auprom_mt_test.is_member(g uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, auprom_mt_test as $$
  select exists (select 1 from auprom_mt_test.memberships m
                 where m.garage_id = g and m.active and m.user_id = auprom_mt_test.current_user_id())
$$;

create or replace function auprom_mt_test.shares_garage(other uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, auprom_mt_test as $$
  select exists (select 1 from auprom_mt_test.memberships me
                 join auprom_mt_test.memberships them on them.garage_id = me.garage_id and them.user_id = other
                 where me.user_id = auprom_mt_test.current_user_id() and me.active
                   and me.garage_id = auprom_mt_test.active_garage_id())
$$;

-- เลขเอกสารถัดไปของสาขา (ล็อกแถวตัวนับ จึงไม่ซ้ำแม้กดพร้อมกัน) — สิทธิ์ตาม RLS ของผู้เรียก
create or replace function auprom_mt_test.next_doc_no(g uuid, b uuid, p_doc_type text, p_prefix text, p_width integer default 3)
returns text language plpgsql set search_path = pg_catalog, auprom_mt_test as $$
declare n integer;
begin
  insert into auprom_mt_test.job_counters as c (garage_id, branch_id, doc_type, prefix, last_number)
  values (g, b, p_doc_type, p_prefix, 1)
  on conflict (garage_id, branch_id, doc_type, prefix) do update set last_number = c.last_number + 1
  returning last_number into n;
  if n is null then
    raise exception 'ไม่มีสิทธิ์ออกเลขเอกสารของสาขานี้' using errcode = '42501';
  end if;
  return p_prefix || lpad(n::text, greatest(p_width, length(n::text)), '0');
end $$;

-- สร้างอู่ใหม่ (ผู้เรียกเป็นเจ้าของ) พร้อมสาขาหลัก สิทธิ์ owner และค่าเริ่มต้น
create or replace function auprom_mt_test.create_garage(p_slug text, p_name text, p_branch_code text default 'HQ', p_branch_name text default 'สำนักงานใหญ่')
returns uuid language plpgsql security definer set search_path = pg_catalog, auprom_mt_test as $$
declare uid uuid := auprom_mt_test.current_user_id(); g uuid;
begin
  if uid is null then raise exception 'ต้องล็อกอินก่อนสร้างอู่' using errcode = '42501'; end if;
  insert into auprom_mt_test.garages (slug, name, owner_user_id) values (p_slug, p_name, uid) returning garage_id into g;
  insert into auprom_mt_test.branches (garage_id, code, name, is_main) values (g, p_branch_code, p_branch_name, true);
  insert into auprom_mt_test.memberships (garage_id, user_id, role) values (g, uid, 'owner');
  insert into auprom_mt_test.garage_settings (garage_id) values (g);
  insert into auprom_mt_test.notification_settings (garage_id) values (g);
  return g;
end $$;

-- ใช้ฝั่งเซิร์ฟเวอร์เท่านั้น (service_role): ผูกบัญชี Supabase Auth กับ app_users ตามอีเมล
create or replace function auprom_mt_test.ensure_app_user(p_auth_user_id uuid, p_email text, p_display_name text default '')
returns uuid language plpgsql security definer set search_path = pg_catalog, auprom_mt_test as $$
declare uid uuid; e text := lower(btrim(p_email));
begin
  insert into auprom_mt_test.app_users (auth_user_id, email, display_name) values (p_auth_user_id, e, coalesce(p_display_name, ''))
  on conflict (email) do update set auth_user_id = coalesce(auprom_mt_test.app_users.auth_user_id, excluded.auth_user_id)
  returning user_id, auth_user_id into uid, p_auth_user_id;
  return uid;
end $$;

-- ───────── trigger: เจ้าของคนสุดท้าย, audit ─────────
create or replace function auprom_mt_test.keep_last_owner() returns trigger
language plpgsql security definer set search_path = pg_catalog, auprom_mt_test as $$
begin
  if not exists (select 1 from auprom_mt_test.garages where garage_id = old.garage_id) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if old.role = 'owner' and old.active
     and (tg_op = 'DELETE' or new.role <> 'owner' or not new.active)
     and not exists (select 1 from auprom_mt_test.memberships m
                     where m.garage_id = old.garage_id and m.role = 'owner' and m.active and m.membership_id <> old.membership_id) then
    raise exception 'อู่ต้องมีเจ้าของอย่างน้อยหนึ่งคน' using errcode = '23514';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create or replace function auprom_mt_test.audit_row() returns trigger
language plpgsql security definer set search_path = pg_catalog, auprom_mt_test as $$
declare
  rec jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  prev jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  g uuid := (rec ->> 'garage_id')::uuid;
  keys jsonb;
  diff jsonb;
begin
  if coalesce(current_setting('auprom_mt_test.importing', true), '') = 'on' then return null; end if;
  if not exists (select 1 from auprom_mt_test.garages where garage_id = g) then return null; end if;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into keys from jsonb_each(rec) where key like '%\_id' escape '\';
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(n.key, n.value) into diff
    from jsonb_each(rec) n
    where n.key not in ('updated_at', 'version') and n.value is distinct from prev -> n.key;
    if diff is null then return null; end if;
  elsif tg_op = 'DELETE' then
    diff := rec;
  end if;
  insert into auprom_mt_test.audit_log (garage_id, table_name, action, row_key, changed, actor_user_id)
  values (g, tg_table_name, lower(tg_op), keys, diff, auprom_mt_test.current_user_id());
  return null;
end $$;

do $trg$
declare t text;
begin
  -- touch_row: ทุกตารางที่มี version
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           join pg_attribute a on a.attrelid = c.oid and a.attname = 'version' and not a.attisdropped
           where n.nspname = 'auprom_mt_test' and c.relkind = 'r' loop
    execute format('drop trigger if exists touch_row on auprom_mt_test.%I', t);
    execute format('create trigger touch_row before update on auprom_mt_test.%I for each row execute function auprom_mt_test.touch_row()', t);
  end loop;
  -- forbid_garage_change: ทุกตารางที่มี garage_id
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           join pg_attribute a on a.attrelid = c.oid and a.attname = 'garage_id' and not a.attisdropped
           where n.nspname = 'auprom_mt_test' and c.relkind = 'r' and c.relname <> 'garages' loop
    execute format('drop trigger if exists forbid_garage_change on auprom_mt_test.%I', t);
    execute format('create trigger forbid_garage_change before update of garage_id on auprom_mt_test.%I for each row execute function auprom_mt_test.forbid_garage_change()', t);
  end loop;
  foreach t in array array['memberships','staff','branches','jobs','claims','claim_lines','payments','cash_closings','stock_items','stock_moves','garage_settings','job_print_docs','customers'] loop
    execute format('drop trigger if exists audit_row on auprom_mt_test.%I', t);
    execute format('create trigger audit_row after insert or update or delete on auprom_mt_test.%I for each row execute function auprom_mt_test.audit_row()', t);
  end loop;
end
$trg$;
drop trigger if exists forbid_garage_change on auprom_mt_test.garages;
create trigger forbid_garage_change before update of garage_id on auprom_mt_test.garages for each row execute function auprom_mt_test.forbid_garage_change();
drop trigger if exists keep_last_owner on auprom_mt_test.memberships;
create trigger keep_last_owner before update or delete on auprom_mt_test.memberships for each row execute function auprom_mt_test.keep_last_owner();

-- ───────── RLS ─────────
-- กลุ่มบทบาท
--   READ   ทุกบทบาท (viewer อ่านได้อย่างเดียว)
--   WRITE  owner manager creator accountant advisor
--   QC     WRITE + qc_inspector          (รายการ QC)
--   MONEY  owner manager creator accountant   (เงินสด/ปิดยอด)  อ่านเพิ่ม advisor
--   ADMIN  owner manager creator         (ตั้งค่า สาขา พนักงาน รายการอ้างอิง audit)
--   OWNER  owner                          (สิทธิ์สมาชิก แก้ข้อมูลอู่)
do $rls$
declare
  r_read  text := quote_literal('{owner,manager,creator,accountant,advisor,qc_inspector,mechanic,contractor,viewer}') || '::text[]';
  r_staff text := quote_literal('{owner,manager,creator,accountant,advisor,qc_inspector,mechanic,contractor}') || '::text[]';
  r_write text := quote_literal('{owner,manager,creator,accountant,advisor}') || '::text[]';
  r_qc    text := quote_literal('{owner,manager,creator,accountant,advisor,qc_inspector}') || '::text[]';
  r_money text := quote_literal('{owner,manager,creator,accountant}') || '::text[]';
  r_mread text := quote_literal('{owner,manager,creator,accountant,advisor,viewer}') || '::text[]';
  r_view  text := quote_literal('{owner,manager,creator,accountant,advisor,qc_inspector,viewer}') || '::text[]';
  r_admin text := quote_literal('{owner,manager,creator}') || '::text[]';
  r_owner text := quote_literal('{owner}') || '::text[]';
  spec text[][];
  i int;
  t text; rd text; wr text;
  p record;
begin
  spec := array[
    -- table, read expr, write expr
    ['branches',          format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_read),  format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_admin)],
    ['staff',             format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_read),  format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_admin)],
    ['garage_settings',   format('auprom_mt_test.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_test.has_access(garage_id, null, %s)', r_admin)],
    ['insurers',          format('auprom_mt_test.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_test.has_access(garage_id, null, %s)', r_admin)],
    ['car_brands',        format('auprom_mt_test.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_test.has_access(garage_id, null, %s)', r_admin)],
    ['part_catalog',      format('auprom_mt_test.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_test.has_access(garage_id, null, %s)', r_admin)],
    ['customers',         format('auprom_mt_test.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_test.has_access(garage_id, null, %s)', r_write)],
    ['vehicles',          format('auprom_mt_test.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_test.has_access(garage_id, null, %s)', r_write)],
    ['blacklist_entries', format('auprom_mt_test.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_test.has_access(garage_id, null, %s)', r_write)],
    ['media',             format('auprom_mt_test.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_test.has_access(garage_id, null, %s)', r_write)],
    ['job_counters',      format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write), format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['jobs',              'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_assignments',   'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_work_lines',    'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['claims',            'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['claim_lines',       'exists (select 1 from auprom_mt_test.claims c where c.garage_id = claim_lines.garage_id and c.claim_id = claim_lines.claim_id)',
                                                                                              format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_damages',       'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_labor_lines',   'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_part_lines',    'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_qc_items',      'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_qc)],
    ['job_installments',  'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_money_notes',   'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_photos',        'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_documents',     'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_print_docs',    'auprom_mt_test.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['payments',          format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_mread), format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_money)],
    ['cash_closings',     format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_mread), format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_money)],
    ['stock_items',       format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_read),  format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['stock_moves',       format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_read),  format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_history',       format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_view), format('auprom_mt_test.has_access(garage_id, branch_id, %s)', r_qc)],
    ['device_seats',      format('auprom_mt_test.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_test.has_access(garage_id, null, %s)', r_staff)],
    ['audit_log',         format('auprom_mt_test.has_access(garage_id, null, %s)', r_admin),      'false'],
    ['import_batches',    format('auprom_mt_test.has_access(garage_id, null, %s)', r_admin),      'false'],
    ['garages',           'auprom_mt_test.is_member(garage_id)',                                   format('auprom_mt_test.has_access(garage_id, null, %s)', r_owner)],
    ['memberships',       format('user_id = auprom_mt_test.current_user_id() or auprom_mt_test.has_access(garage_id, null, %s)', r_admin),
                                                                                              format('auprom_mt_test.has_access(garage_id, null, %s)', r_owner)],
    ['notification_settings', format('(user_id is null and auprom_mt_test.has_access(garage_id, null, %s)) or (user_id = auprom_mt_test.current_user_id() and auprom_mt_test.has_access(garage_id, null, %s))', r_read, r_read),
                                                                                              format('(user_id is null and auprom_mt_test.has_access(garage_id, null, %s)) or (user_id = auprom_mt_test.current_user_id() and auprom_mt_test.has_access(garage_id, null, %s))', r_admin, r_staff)],
    ['app_users',         'user_id = auprom_mt_test.current_user_id() or auprom_mt_test.shares_garage(user_id)', 'user_id = auprom_mt_test.current_user_id()']
  ];
  for i in 1 .. array_length(spec, 1) loop
    t := spec[i][1]; rd := spec[i][2]; wr := spec[i][3];
    execute format('alter table auprom_mt_test.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'auprom_mt_test' and tablename = t loop
      execute format('drop policy %I on auprom_mt_test.%I', p.policyname, t);
    end loop;
    execute format('create policy mt_select on auprom_mt_test.%I for select to authenticated using (%s)', t, rd);
    execute format('create policy mt_insert on auprom_mt_test.%I for insert to authenticated with check (%s)', t, wr);
    execute format('create policy mt_update on auprom_mt_test.%I for update to authenticated using (%s) with check (%s)', t, wr, wr);
    execute format('create policy mt_delete on auprom_mt_test.%I for delete to authenticated using (%s)', t, wr);
  end loop;
  -- อู่: สร้างผ่าน create_garage() เท่านั้น และลบผ่าน API ไม่ได้ (ปิดอู่ด้วย status)
  execute 'drop policy mt_insert on auprom_mt_test.garages';
  execute 'drop policy mt_delete on auprom_mt_test.garages';
  execute 'create policy mt_insert on auprom_mt_test.garages for insert to authenticated with check (false)';
  execute 'create policy mt_delete on auprom_mt_test.garages for delete to authenticated using (false)';
  -- ตรวจว่าไม่มีตารางใดหลุดจาก RLS
  for p in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'auprom_mt_test' and c.relkind = 'r' and not c.relrowsecurity loop
    raise exception 'ตาราง % ยังไม่เปิด RLS', p.relname;
  end loop;
end
$rls$;

-- ───────── ย้ายข้อมูลจาก garage.json (หนึ่งไฟล์ = หนึ่งอู่ + สาขาหลัก) ─────────
create or replace function auprom_mt_test._t(j jsonb, k text) returns text
language sql immutable set search_path = pg_catalog as $$
  select coalesce(case jsonb_typeof(j -> k) when 'string' then j ->> k when 'number' then j ->> k when 'boolean' then j ->> k end, '')
$$;

create or replace function auprom_mt_test._n(j jsonb, k text) returns numeric
language sql immutable set search_path = pg_catalog as $$
  select coalesce(case jsonb_typeof(j -> k)
                    when 'number' then (j ->> k)::numeric
                    when 'string' then case when btrim(j ->> k) ~ '^-?[0-9]+(\.[0-9]+)?$' then btrim(j ->> k)::numeric end
                  end, 0)
$$;

create or replace function auprom_mt_test._ts(v text) returns timestamptz
language plpgsql stable set search_path = pg_catalog as $$
begin
  if v is null or btrim(v) = '' then return null; end if;
  return v::timestamptz;
exception when others then
  return null;
end $$;

create or replace function auprom_mt_test._a(j jsonb) returns jsonb
language sql immutable set search_path = pg_catalog as $$
  select case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end
$$;

create or replace function auprom_mt_test._strs(j jsonb) returns text[]
language sql immutable set search_path = pg_catalog as $$
  select coalesce(array_agg(btrim(e #>> '{}') order by o), '{}')
  from jsonb_array_elements(case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end) with ordinality as x(e, o)
  where jsonb_typeof(e) in ('string', 'number') and btrim(e #>> '{}') <> ''
$$;

create or replace function auprom_mt_test._staff(g uuid, p_name text, p_role text) returns uuid
language plpgsql set search_path = pg_catalog, auprom_mt_test as $$
declare sid uuid; nm text := btrim(coalesce(p_name, ''));
begin
  if nm = '' then return null; end if;
  select staff_id into sid from auprom_mt_test.staff where garage_id = g and lower(btrim(display_name)) = lower(nm);
  if sid is null then
    insert into auprom_mt_test.staff (garage_id, display_name, roles)
    values (g, nm, case when p_role is null then '{}'::text[] else array[p_role] end) returning staff_id into sid;
  elsif p_role is not null then
    update auprom_mt_test.staff set roles = array(select distinct unnest(roles || array[p_role]) order by 1)
    where garage_id = g and staff_id = sid and not (p_role = any (roles));
  end if;
  return sid;
end $$;

-- p_doc  = เนื้อหา garage.json ทั้งไฟล์ ({ v, ownerKey, shop, customers, jobs, blacklist, savedAt })
-- p_slug = ชื่อย่อของอู่ใน .com (เช่น 'auprom')   p_owner_email = อีเมลเจ้าของ (ได้สิทธิ์ owner)
-- p_side = ไฟล์ข้างเคียง (ไม่บังคับ): { "history": [HistoryEntry...], "deviceSeats": [...] }
-- คืนค่า batch_id (ใช้กับ undo_import)  ถ้า ownerKey นี้ถูก import แล้วจะหยุด
create or replace function auprom_mt_test.import_garage_json(p_doc jsonb, p_slug text, p_owner_email text default null, p_side jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = pg_catalog, auprom_mt_test as $$
#variable_conflict use_column
declare
  shop jsonb := coalesce(p_doc -> 'shop', '{}'::jsonb);
  owner_key text := auprom_mt_test._t(p_doc, 'ownerKey');
  g uuid; b uuid; batch uuid; owner_uid uuid;
  j jsonb; c jsonb; x jsonb; o bigint; o2 bigint;
  jid uuid; cid uuid; vid uuid; clid uuid; did uuid; sid uuid; iid uuid;
  claim_map jsonb; damage_map jsonb;
  job_map jsonb := '{}'::jsonb; item_map jsonb := '{}'::jsonb;
  st text; jt text; jno text; dup boolean; pk text; nm text;
  role_list record;
  dk text; dv jsonb; dno text;
  skipped integer := 0;
  counts jsonb;
begin
  perform set_config('auprom_mt_test.importing', 'on', true);
  if jsonb_typeof(p_doc) is distinct from 'object' or jsonb_typeof(shop) is distinct from 'object' then
    raise exception 'import: ข้อมูลไม่ใช่ garage.json (ต้องมี shop)';
  end if;
  if owner_key <> '' and exists (select 1 from auprom_mt_test.garages where legacy_owner_key = owner_key) then
    raise exception 'import: ownerKey นี้ถูก import แล้ว ให้ undo_import ก่อน';
  end if;

  if coalesce(btrim(p_owner_email), '') <> '' then
    insert into auprom_mt_test.app_users (email) values (lower(btrim(p_owner_email)))
    on conflict (email) do update set email = excluded.email returning user_id into owner_uid;
  end if;

  insert into auprom_mt_test.garages (slug, name, phone, address, tax_id, owner_user_id, legacy_owner_key)
  values (p_slug, coalesce(nullif(btrim(auprom_mt_test._t(shop, 'name')), ''), 'อู่พร้อม'), auprom_mt_test._t(shop, 'phone'),
          auprom_mt_test._t(shop, 'address'), auprom_mt_test._t(shop -> 'docs', 'taxId'), owner_uid, nullif(owner_key, ''))
  returning garage_id into g;
  insert into auprom_mt_test.branches (garage_id, code, name, print_label, is_main)
  values (g, 'HQ', coalesce(nullif(btrim(auprom_mt_test._t(shop -> 'docs', 'branch')), ''), 'สำนักงานใหญ่'), auprom_mt_test._t(shop -> 'docs', 'branch'), true)
  returning branch_id into b;
  if owner_uid is not null then
    insert into auprom_mt_test.memberships (garage_id, user_id, role) values (g, owner_uid, 'owner');
  end if;

  -- ตั้งค่า / แจ้งเตือน / รายการอ้างอิง
  insert into auprom_mt_test.garage_settings (garage_id, doc_settings, repair_qc, pre_qc)
  values (g, case when jsonb_typeof(shop -> 'docs') = 'object' then (shop -> 'docs') - 'branch' else '{}'::jsonb end,
          auprom_mt_test._strs(shop -> 'repairQc'), auprom_mt_test._strs(shop -> 'preQc'));
  insert into auprom_mt_test.notification_settings (garage_id, alert_lead_days, browser_notify, show_qc_bell, dismissed_alerts)
  values (g, least(30, greatest(0, coalesce(nullif(auprom_mt_test._n(shop, 'alertLeadDays'), 0), 1)))::int,
          coalesce(shop ->> 'browserNotify', 'false') = 'true', coalesce(shop ->> 'showQcBell', 'true') <> 'false',
          auprom_mt_test._strs(shop -> 'dismissedAlerts'));
  insert into auprom_mt_test.insurers (garage_id, name, position)
    select g, n, o from unnest(auprom_mt_test._strs(shop -> 'insurers')) with ordinality u(n, o) on conflict do nothing;
  insert into auprom_mt_test.car_brands (garage_id, name, position)
    select g, n, o from unnest(auprom_mt_test._strs(shop -> 'brands')) with ordinality u(n, o) on conflict do nothing;
  insert into auprom_mt_test.part_catalog (garage_id, name, position)
    select g, n, o from unnest(auprom_mt_test._strs(shop -> 'parts')) with ordinality u(n, o) on conflict do nothing;

  -- พนักงาน (list ชื่อ → staff + บทบาท)
  for role_list in select * from (values ('owners','owner'),('managers','manager'),('creators','creator'),('accountants','accountant'),
                                         ('advisors','advisor'),('qcInspectors','qc_inspector'),('mechanics','mechanic'),('contractors','contractor')) v(k, r) loop
    foreach nm in array auprom_mt_test._strs(shop -> role_list.k) loop
      perform auprom_mt_test._staff(g, nm, role_list.r);
    end loop;
  end loop;

  -- ลูกค้า / บัญชีดำ
  for c in select e from jsonb_array_elements(auprom_mt_test._a(p_doc -> 'customers')) e where jsonb_typeof(e) = 'object' loop
    insert into auprom_mt_test.customers (garage_id, legacy_id, name, phone, line_id, email, address, tax_id, notes, created_at)
    values (g, nullif(auprom_mt_test._t(c, 'id'), ''), auprom_mt_test._t(c, 'name'), auprom_mt_test._t(c, 'phone'), auprom_mt_test._t(c, 'lineId'),
            auprom_mt_test._t(c, 'email'), auprom_mt_test._t(c, 'address'), auprom_mt_test._t(c, 'taxId'), auprom_mt_test._t(c, 'notes'),
            coalesce(auprom_mt_test._ts(c ->> 'createdAt'), now()))
    on conflict do nothing;
  end loop;
  insert into auprom_mt_test.blacklist_entries (garage_id, legacy_id, name, phone, plate, notes, created_at)
    select g, nullif(auprom_mt_test._t(e, 'id'), ''), auprom_mt_test._t(e, 'name'), auprom_mt_test._t(e, 'phone'), auprom_mt_test._t(e, 'plate'),
           auprom_mt_test._t(e, 'notes'), coalesce(auprom_mt_test._ts(e ->> 'createdAt'), now())
    from jsonb_array_elements(auprom_mt_test._a(p_doc -> 'blacklist')) e where jsonb_typeof(e) = 'object';

  -- สต็อก (เข้าสาขาหลัก)
  for c in select e from jsonb_array_elements(auprom_mt_test._a(shop -> 'stockItems')) e where jsonb_typeof(e) = 'object' loop
    if btrim(auprom_mt_test._t(c, 'name')) = '' then skipped := skipped + 1; continue; end if;
    insert into auprom_mt_test.stock_items (garage_id, branch_id, legacy_id, name, sku, unit, qty, min_qty, cost, location)
    values (g, b, nullif(auprom_mt_test._t(c, 'id'), ''), auprom_mt_test._t(c, 'name'),
            case when exists (select 1 from auprom_mt_test.stock_items s where s.garage_id = g and s.branch_id = b and lower(s.sku) = lower(auprom_mt_test._t(c, 'sku')))
                 then '' else auprom_mt_test._t(c, 'sku') end,
            auprom_mt_test._t(c, 'unit'), auprom_mt_test._n(c, 'qty'), auprom_mt_test._n(c, 'minQty'), auprom_mt_test._n(c, 'cost'), auprom_mt_test._t(c, 'location'))
    on conflict do nothing
    returning item_id into iid;
    if iid is not null and auprom_mt_test._t(c, 'id') <> '' then item_map := item_map || jsonb_build_object(auprom_mt_test._t(c, 'id'), iid); end if;
    iid := null;
  end loop;

  -- ใบงาน
  for j in select e from jsonb_array_elements(auprom_mt_test._a(p_doc -> 'jobs')) e where jsonb_typeof(e) = 'object' loop
    cid := null; vid := null;
    select customer_id into cid from auprom_mt_test.customers where garage_id = g and legacy_id = nullif(auprom_mt_test._t(j, 'customerId'), '');
    pk := upper(regexp_replace(auprom_mt_test._t(j, 'plate'), '[\s\-\.]', '', 'g'));
    if pk <> '' then
      select vehicle_id into vid from auprom_mt_test.vehicles where garage_id = g and plate_key = pk;
      if vid is null then
        insert into auprom_mt_test.vehicles (garage_id, customer_id, plate, province, brand, model, variant, year, color, vin, engine_no)
        values (g, cid, auprom_mt_test._t(j, 'plate'), auprom_mt_test._t(j -> 'intake', 'plateProvince'), auprom_mt_test._t(j, 'brand'), auprom_mt_test._t(j, 'model'),
                auprom_mt_test._t(j, 'variant'), auprom_mt_test._t(j, 'year'), auprom_mt_test._t(j, 'color'), auprom_mt_test._t(j, 'vin'),
                auprom_mt_test._t(j -> 'intake', 'engineNo'))
        returning vehicle_id into vid;
      end if;
    end if;
    st := auprom_mt_test._t(j, 'status');
    if st not in ('queued','received','inspecting','waiting_parts','repairing','qc','ready','delivered','recovered','cancelled') then st := 'received'; end if;
    jt := case when auprom_mt_test._t(j, 'jobType') = 'insurance' then 'insurance' else 'cash' end;
    jno := btrim(auprom_mt_test._t(j, 'jobNumber'));
    dup := jno <> '' and exists (select 1 from auprom_mt_test.jobs where garage_id = g and branch_id = b and job_no = jno and not duplicate_flag);
    if auprom_mt_test._t(j, 'id') <> '' and job_map ? auprom_mt_test._t(j, 'id') then skipped := skipped + 1; continue; end if;

    insert into auprom_mt_test.jobs (garage_id, branch_id, legacy_id, job_no, duplicate_flag, customer_id, vehicle_id, plate, job_type, status,
      mileage, insurance_company, claim_number, received_at, appointment_at, promised_at, delivered_at, advisor_name, mechanic_name, notes,
      qc_status, qc_by, qc_at, qc_notes, qc_entered_at, cost_parts, cost_labor, cost_other, cost_other_note, quoted_price, discount,
      paid_amount, approved_amount, paid_at, approved_at, money_pay_status, money_note, intake, created_by, updated_by, extra, created_at, updated_at)
    values (g, b, nullif(auprom_mt_test._t(j, 'id'), ''), jno, dup, cid, vid, auprom_mt_test._t(j, 'plate'), jt, st,
      auprom_mt_test._t(j, 'mileage'), auprom_mt_test._t(j, 'insuranceCompany'), auprom_mt_test._t(j, 'claimNumber'), auprom_mt_test._ts(j ->> 'receivedAt'),
      auprom_mt_test._t(j, 'appointmentAt'), auprom_mt_test._t(j, 'promisedAt'), auprom_mt_test._t(j, 'deliveredAt'), auprom_mt_test._t(j, 'advisor'),
      auprom_mt_test._t(j, 'mechanic'), auprom_mt_test._t(j, 'notes'),
      case when auprom_mt_test._t(j, 'qcStatus') in ('pending','checking','passed','rework') then auprom_mt_test._t(j, 'qcStatus') else 'pending' end,
      auprom_mt_test._t(j, 'qcBy'), auprom_mt_test._t(j, 'qcAt'), auprom_mt_test._t(j, 'qcNotes'), auprom_mt_test._t(j, 'qcEnteredAt'),
      auprom_mt_test._n(j, 'costParts'), auprom_mt_test._n(j, 'costLabor'), auprom_mt_test._n(j, 'costOther'), auprom_mt_test._t(j, 'costOtherNote'),
      auprom_mt_test._n(j, 'quotedPrice'), auprom_mt_test._n(j, 'discount'), auprom_mt_test._n(j, 'paidAmount'), auprom_mt_test._n(j, 'approvedAmount'),
      auprom_mt_test._t(j, 'paidAt'), auprom_mt_test._t(j, 'approvedAt'),
      case when auprom_mt_test._t(j, 'moneyPayStatus') in ('due','paid','partial') then auprom_mt_test._t(j, 'moneyPayStatus') else '' end,
      auprom_mt_test._t(j, 'moneyNote'),
      case when jsonb_typeof(j -> 'intake') = 'object' then j -> 'intake' else '{}'::jsonb end,
      case when jsonb_typeof(j -> 'createdBy') = 'object' then j -> 'createdBy' end,
      case when jsonb_typeof(j -> 'updatedBy') = 'object' then j -> 'updatedBy' end,
      j - array['id','jobNumber','plate','brand','model','year','color','mileage','customerId','jobType','insuranceCompany','claimNumber','status',
                'receivedAt','appointmentAt','promisedAt','deliveredAt','advisor','mechanic','notes','workLines','damages','album','afterAlbum',
                'partsAlbum','claims','docs','qcStatus','qcBy','qcAt','qcNotes','qcItems','preQcItems','qcEnteredAt','laborLines','partLines',
                'cashLines','costParts','costLabor','costOther','costOtherNote','quotedPrice','discount','paidAmount','approvedAmount','paidAt',
                'approvedAt','installments','charges','moneyPayStatus','moneyNote','createdAt','updatedAt','createdBy','updatedBy','vin','variant',
                'intake','invoiceDoc','invoiceDocs','invoiceSkip','extraInvoices','quoteHidden','extraQuotes','quotes','quote'],
      coalesce(auprom_mt_test._ts(j ->> 'createdAt'), now()), coalesce(auprom_mt_test._ts(j ->> 'updatedAt'), now()))
    returning job_id into jid;
    if auprom_mt_test._t(j, 'id') <> '' then job_map := job_map || jsonb_build_object(auprom_mt_test._t(j, 'id'), jid); end if;

    -- ผู้รับผิดชอบ
    sid := auprom_mt_test._staff(g, auprom_mt_test._t(j, 'advisor'), null);
    if sid is not null then insert into auprom_mt_test.job_assignments (garage_id, branch_id, job_id, staff_id, duty) values (g, b, jid, sid, 'advisor') on conflict do nothing; end if;
    sid := auprom_mt_test._staff(g, auprom_mt_test._t(j, 'mechanic'), null);
    if sid is not null then insert into auprom_mt_test.job_assignments (garage_id, branch_id, job_id, staff_id, duty) values (g, b, jid, sid, 'mechanic') on conflict do nothing; end if;
    sid := auprom_mt_test._staff(g, auprom_mt_test._t(j, 'qcBy'), null);
    if sid is not null then insert into auprom_mt_test.job_assignments (garage_id, branch_id, job_id, staff_id, duty) values (g, b, jid, sid, 'qc') on conflict do nothing; end if;

    insert into auprom_mt_test.job_work_lines (garage_id, branch_id, job_id, legacy_id, position, text)
      select g, b, jid, nullif(auprom_mt_test._t(e, 'id'), ''), o, auprom_mt_test._t(e, 'text')
      from jsonb_array_elements(auprom_mt_test._a(j -> 'workLines')) with ordinality x(e, o) where jsonb_typeof(e) = 'object';

    -- เคลม
    claim_map := '{}'::jsonb;
    for c, o in select e, ord from jsonb_array_elements(auprom_mt_test._a(j -> 'claims')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object' loop
      insert into auprom_mt_test.claims (garage_id, branch_id, job_id, legacy_id, title, claim_no, insurance_company, source, payment_status, damage_level,
        cost_parts, cost_labor, cost_other, cost_other_note, quoted_price, discount, paid_amount, payment_due_at, paid_at, approved_at, notes,
        parts, emcs, comments)
      values (g, b, jid, nullif(auprom_mt_test._t(c, 'id'), ''), auprom_mt_test._t(c, 'title'), auprom_mt_test._t(c, 'claimNumber'), auprom_mt_test._t(c, 'insuranceCompany'),
        case when auprom_mt_test._t(c, 'source') = 'emcs' then 'emcs' else '' end,
        case when auprom_mt_test._t(c, 'paymentStatus') in ('priced','claimed','paid') then auprom_mt_test._t(c, 'paymentStatus') else 'priced' end,
        case when auprom_mt_test._t(c, 'damageLevel') in ('A','B','C','D') then auprom_mt_test._t(c, 'damageLevel') else '' end,
        auprom_mt_test._n(c, 'costParts'), auprom_mt_test._n(c, 'costLabor'), auprom_mt_test._n(c, 'costOther'), auprom_mt_test._t(c, 'costOtherNote'),
        auprom_mt_test._n(c, 'quotedPrice'), auprom_mt_test._n(c, 'discount'), auprom_mt_test._n(c, 'paidAmount'),
        auprom_mt_test._t(c, 'paymentDueAt'), auprom_mt_test._t(c, 'paidAt'), auprom_mt_test._t(c, 'approvedAt'), auprom_mt_test._t(c, 'notes'),
        auprom_mt_test._a(c -> 'damages'),
        c - array['id','title','claimNumber','insuranceCompany','source','paymentStatus','damageLevel','costParts','costLabor','costOther',
                  'costOtherNote','quotedPrice','discount','paidAmount','paymentDueAt','paidAt','approvedAt','notes','damages','extras',
                  'oldDamages','charges','album','lines','comments'],
        auprom_mt_test._a(c -> 'comments'))
      returning claim_id into clid;
      if auprom_mt_test._t(c, 'id') <> '' then claim_map := claim_map || jsonb_build_object(auprom_mt_test._t(c, 'id'), clid); end if;
      insert into auprom_mt_test.claim_lines (garage_id, branch_id, claim_id, legacy_id, kind, line_no, part_no, item, qty, full_price, quoted_grade,
        quoted, approved_grade, approved, discount_pct, supplier, round, status)
        select g, b, clid, nullif(auprom_mt_test._t(e, 'id'), ''),
               case when auprom_mt_test._t(e, 'kind') in ('labor','part','other') then auprom_mt_test._t(e, 'kind') else 'other' end,
               coalesce(nullif(auprom_mt_test._n(e, 'no'), 0), ord)::int, auprom_mt_test._t(e, 'partNo'), auprom_mt_test._t(e, 'item'), auprom_mt_test._n(e, 'qty'),
               auprom_mt_test._n(e, 'fullPrice'), auprom_mt_test._t(e, 'quotedGrade'), auprom_mt_test._n(e, 'quoted'), auprom_mt_test._t(e, 'approvedGrade'),
               auprom_mt_test._n(e, 'approved'), least(100, greatest(0, auprom_mt_test._n(e, 'discountPct'))), auprom_mt_test._t(e, 'supplier'),
               auprom_mt_test._t(e, 'round'), auprom_mt_test._t(e, 'status')
        from jsonb_array_elements(auprom_mt_test._a(c -> 'lines')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';
      insert into auprom_mt_test.job_money_notes (garage_id, branch_id, job_id, claim_id, category, label, amount, collected_at, position)
        select g, b, jid, clid, cat, auprom_mt_test._t(e, 'label'), auprom_mt_test._n(e, 'amount'), auprom_mt_test._t(e, 'collectedAt'), ord
        from (values ('charge', c -> 'charges'), ('extra', c -> 'extras'), ('old_damage', c -> 'oldDamages')) v(cat, arr),
             jsonb_array_elements(auprom_mt_test._a(v.arr)) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';
      insert into auprom_mt_test.job_photos (garage_id, branch_id, job_id, album, claim_id, ref, position)
        select g, b, jid, 'claim', clid, r, ord from unnest(auprom_mt_test._strs(c -> 'album')) with ordinality u(r, ord);
    end loop;

    -- ความเสียหาย
    for c, o in select e, ord from jsonb_array_elements(auprom_mt_test._a(j -> 'damages')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object' loop
      insert into auprom_mt_test.job_damages (garage_id, branch_id, job_id, legacy_id, claim_id, area, area_custom, description, severity,
        supply_shop, supply_insurance, part_cost, bill_kind, position)
      values (g, b, jid, nullif(auprom_mt_test._t(c, 'id'), ''), (claim_map ->> auprom_mt_test._t(c, 'claimId'))::uuid, auprom_mt_test._t(c, 'area'),
        auprom_mt_test._t(c, 'areaCustom'), auprom_mt_test._t(c, 'description'),
        case when auprom_mt_test._t(c, 'severity') in ('A','B','C','D') then auprom_mt_test._t(c, 'severity') end,
        coalesce(c ->> 'supplyShop', 'false') = 'true', coalesce(c ->> 'supplyInsurance', 'false') = 'true', auprom_mt_test._n(c, 'partCost'),
        case when auprom_mt_test._t(c, 'billKind') in ('labor','part') then auprom_mt_test._t(c, 'billKind') else '' end, o)
      returning damage_id into did;
      insert into auprom_mt_test.job_photos (garage_id, branch_id, job_id, album, damage_id, ref, position)
        select g, b, jid, 'damage', did, r, ord from unnest(auprom_mt_test._strs(c -> 'photos')) with ordinality u(r, ord);
    end loop;

    for c, o in select e, ord from jsonb_array_elements(auprom_mt_test._a(j -> 'laborLines')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object' loop
      if auprom_mt_test._t(c, 'dept') not in ('knock','putty','paint','polish','contract') then skipped := skipped + 1; continue; end if;
      insert into auprom_mt_test.job_labor_lines (garage_id, branch_id, job_id, dept, amount, days, names, position)
      values (g, b, jid, auprom_mt_test._t(c, 'dept'), auprom_mt_test._n(c, 'amount'), auprom_mt_test._n(c, 'days'), auprom_mt_test._strs(c -> 'names'), o);
      foreach nm in array auprom_mt_test._strs(c -> 'names') loop
        sid := auprom_mt_test._staff(g, nm, null);
        insert into auprom_mt_test.job_assignments (garage_id, branch_id, job_id, staff_id, duty) values (g, b, jid, sid, 'labor') on conflict do nothing;
      end loop;
    end loop;

    insert into auprom_mt_test.job_part_lines (garage_id, branch_id, job_id, legacy_id, list, name, approved, bought, kind, position)
      select g, b, jid, nullif(auprom_mt_test._t(e, 'id'), ''), l, auprom_mt_test._t(e, 'name'), auprom_mt_test._n(e, 'approved'), auprom_mt_test._n(e, 'bought'),
             case when auprom_mt_test._t(e, 'kind') in ('labor','part') then auprom_mt_test._t(e, 'kind') else '' end, ord
      from (values ('part', j -> 'partLines'), ('cash', j -> 'cashLines')) v(l, arr),
           jsonb_array_elements(auprom_mt_test._a(v.arr)) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';

    insert into auprom_mt_test.job_qc_items (garage_id, branch_id, job_id, phase, label, result, note, position)
      select g, b, jid, ph, auprom_mt_test._t(e, 'label'),
             case when auprom_mt_test._t(e, 'result') in ('pending','ok','fail') then auprom_mt_test._t(e, 'result') else 'pending' end,
             auprom_mt_test._t(e, 'note'), ord
      from (values ('repair', j -> 'qcItems'), ('pre', j -> 'preQcItems')) v(ph, arr),
           jsonb_array_elements(auprom_mt_test._a(v.arr)) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';

    insert into auprom_mt_test.job_installments (garage_id, branch_id, job_id, amount, due_at, paid_at, note, position)
      select g, b, jid, auprom_mt_test._n(e, 'amount'), auprom_mt_test._t(e, 'dueAt'), auprom_mt_test._t(e, 'paidAt'), auprom_mt_test._t(e, 'note'), ord
      from jsonb_array_elements(auprom_mt_test._a(j -> 'installments')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';

    insert into auprom_mt_test.job_money_notes (garage_id, branch_id, job_id, category, label, amount, collected_at, position)
      select g, b, jid, 'charge', auprom_mt_test._t(e, 'label'), auprom_mt_test._n(e, 'amount'), auprom_mt_test._t(e, 'collectedAt'), ord
      from jsonb_array_elements(auprom_mt_test._a(j -> 'charges')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';

    insert into auprom_mt_test.job_photos (garage_id, branch_id, job_id, album, ref, position)
      select g, b, jid, al, r, ord
      from (values ('intake', j -> 'album'), ('after', j -> 'afterAlbum'), ('parts', j -> 'partsAlbum')) v(al, arr),
           unnest(auprom_mt_test._strs(v.arr)) with ordinality u(r, ord);

    insert into auprom_mt_test.job_documents (garage_id, branch_id, job_id, legacy_id, kind, name, mime, ref, created_at)
      select g, b, jid, nullif(auprom_mt_test._t(e, 'id'), ''),
             case when auprom_mt_test._t(e, 'kind') in ('registration','insurance_policy','price_sheet','requisition','parts_list','damage_quote')
                  then auprom_mt_test._t(e, 'kind') else 'other' end,
             auprom_mt_test._t(e, 'name'), auprom_mt_test._t(e, 'mime'), auprom_mt_test._t(e, 'dataUrl'), coalesce(auprom_mt_test._ts(e ->> 'createdAt'), now())
      from jsonb_array_elements(auprom_mt_test._a(j -> 'docs')) e where jsonb_typeof(e) = 'object';

    -- เอกสารพิมพ์ 4 แบบ: ใบรับรถ (intake) ใบ Job (job_sheet) ใบแจ้งหนี้ (invoice) ใบเสนอราคา (quote)
    insert into auprom_mt_test.job_print_docs (garage_id, branch_id, job_id, doc_type, doc_key, issued_at, data)
    values (g, b, jid, 'intake', '', auprom_mt_test._t(j -> 'intake', 'signDate'),
            jsonb_strip_nulls(jsonb_build_object('emcsIntakeNo', j -> 'intake' -> 'emcsIntakeNo', 'showEstimate', j -> 'intake' -> 'showEstimate'))),
           (g, b, jid, 'job_sheet', '', '', '{}'::jsonb);
    for dk, dv in
      select key, value from jsonb_each(case when jsonb_typeof(j -> 'invoiceDocs') = 'object' then j -> 'invoiceDocs' else '{}'::jsonb end)
      union all
      select coalesce(nullif(auprom_mt_test._t(j -> 'invoiceDoc', 'billTo'), ''), 'customer'), j -> 'invoiceDoc' where jsonb_typeof(j -> 'invoiceDoc') = 'object'
      union all
      select 'extra:' || auprom_mt_test._t(e, 'id'), jsonb_build_object('title', auprom_mt_test._t(e, 'title'))
      from jsonb_array_elements(auprom_mt_test._a(j -> 'extraInvoices')) e where jsonb_typeof(e) = 'object' and auprom_mt_test._t(e, 'id') <> ''
    loop
      if jsonb_typeof(dv) <> 'object' then continue; end if;
      dno := btrim(auprom_mt_test._t(dv, 'docNo'));
      if dno <> '' and exists (select 1 from auprom_mt_test.job_print_docs where garage_id = g and branch_id = b and doc_type = 'invoice' and doc_no = dno) then
        dv := dv || '{"duplicateDocNo": true}'::jsonb; dno := '';
      end if;
      insert into auprom_mt_test.job_print_docs (garage_id, branch_id, job_id, doc_type, doc_key, doc_no, title, issued_at, hidden, data)
      values (g, b, jid, 'invoice', dk, dno, auprom_mt_test._t(dv, 'title'), auprom_mt_test._t(dv, 'issuedAt'),
              dk in (select unnest(auprom_mt_test._strs(j -> 'invoiceSkip'))), dv)
      on conflict (garage_id, job_id, doc_type, doc_key) do nothing;
    end loop;
    for dk, dv in
      select 'main', coalesce(case when jsonb_typeof(j -> 'quote') = 'object' then j -> 'quote' end, '{}'::jsonb)
      union all
      select key, value from jsonb_each(case when jsonb_typeof(j -> 'quotes') = 'object' then j -> 'quotes' else '{}'::jsonb end)
      union all
      select auprom_mt_test._t(e, 'id'), jsonb_build_object('title', auprom_mt_test._t(e, 'title'))
      from jsonb_array_elements(auprom_mt_test._a(j -> 'extraQuotes')) e where jsonb_typeof(e) = 'object' and auprom_mt_test._t(e, 'id') <> ''
    loop
      if jsonb_typeof(dv) <> 'object' then continue; end if;
      dno := btrim(auprom_mt_test._t(dv, 'docNo'));
      if dno <> '' and exists (select 1 from auprom_mt_test.job_print_docs where garage_id = g and branch_id = b and doc_type = 'quote' and doc_no = dno) then
        dv := dv || '{"duplicateDocNo": true}'::jsonb; dno := '';
      end if;
      insert into auprom_mt_test.job_print_docs (garage_id, branch_id, job_id, doc_type, doc_key, doc_no, title, issued_at, hidden, data)
      values (g, b, jid, 'quote', dk, dno,
              coalesce(nullif(auprom_mt_test._t(dv, 'title'), ''), (select auprom_mt_test._t(e, 'title') from jsonb_array_elements(auprom_mt_test._a(j -> 'extraQuotes')) e where auprom_mt_test._t(e, 'id') = dk limit 1), ''),
              auprom_mt_test._t(dv, 'issuedAt'), dk = 'main' and coalesce(j ->> 'quoteHidden', 'false') = 'true', dv)
      on conflict (garage_id, job_id, doc_type, doc_key) do nothing;
    end loop;
  end loop;

  -- การเคลื่อนไหวสต็อก
  for c in select e from jsonb_array_elements(auprom_mt_test._a(shop -> 'stockMoves')) e where jsonb_typeof(e) = 'object' loop
    iid := (item_map ->> auprom_mt_test._t(c, 'itemId'))::uuid;
    if iid is null or auprom_mt_test._t(c, 'kind') not in ('in','out','adjust')
       or (auprom_mt_test._t(c, 'kind') <> 'adjust' and abs(auprom_mt_test._n(c, 'qty')) = 0)
       or (auprom_mt_test._t(c, 'kind') = 'adjust' and auprom_mt_test._n(c, 'qty') < 0) then
      skipped := skipped + 1; continue;
    end if;
    insert into auprom_mt_test.stock_moves (garage_id, branch_id, legacy_id, item_id, kind, qty, unit_cost, job_id, legacy_job_id, plate, note, at)
    values (g, b, nullif(auprom_mt_test._t(c, 'id'), ''), iid, auprom_mt_test._t(c, 'kind'),
            case when auprom_mt_test._t(c, 'kind') = 'adjust' then auprom_mt_test._n(c, 'qty') else abs(auprom_mt_test._n(c, 'qty')) end,
            auprom_mt_test._n(c, 'unitCost'), (job_map ->> auprom_mt_test._t(c, 'jobId'))::uuid, auprom_mt_test._t(c, 'jobId'),
            auprom_mt_test._t(c, 'plate'), auprom_mt_test._t(c, 'note'), coalesce(auprom_mt_test._ts(c ->> 'at'), now()));
  end loop;

  -- ไฟล์ media:<id> → ตาราง media (ย้ายตัวไฟล์ไป garages/<garage_id>/media/ เป็นงานฝั่งแอป)
  insert into auprom_mt_test.media (garage_id, legacy_ref, storage_path)
    select distinct on (ref) g, ref, 'garages/' || g::text || '/media/' || regexp_replace(lower(substr(ref, 7)), '[^a-z0-9._-]', '_', 'g') || '.txt'
    from (select ref from auprom_mt_test.job_photos where garage_id = g union select ref from auprom_mt_test.job_documents where garage_id = g) r
    where ref like 'media:_%'
    on conflict do nothing;
  update auprom_mt_test.job_photos p set media_id = m.media_id from auprom_mt_test.media m
    where p.garage_id = g and m.garage_id = g and m.legacy_ref = p.ref;
  update auprom_mt_test.job_documents d set media_id = m.media_id from auprom_mt_test.media m
    where d.garage_id = g and m.garage_id = g and m.legacy_ref = d.ref;

  -- ตัวนับเลขงาน: ต่อจากเลขสูงสุดเดิมของแต่ละ prefix
  insert into auprom_mt_test.job_counters (garage_id, branch_id, doc_type, prefix, last_number)
    select g, b, 'job', m[1], max(m[2]::int)
    from (select regexp_match(job_no, '^(.*?)([0-9]{1,9})$') m from auprom_mt_test.jobs where garage_id = g and job_no <> '') s
    where m is not null
    group by m[1];

  -- ไฟล์ข้างเคียง
  insert into auprom_mt_test.job_history (garage_id, legacy_id, branch_id, job_id, job_no, plate, action, actor, advisor, crew, created_by_name, changes, at)
    select g, nullif(auprom_mt_test._t(e, 'id'), ''), b, (job_map ->> auprom_mt_test._t(e, 'jobId'))::uuid, auprom_mt_test._t(e, 'jobNumber'),
           auprom_mt_test._t(e, 'plate'), auprom_mt_test._t(e, 'action'),
           case when jsonb_typeof(e -> 'actor') = 'object' then e -> 'actor' else '{}'::jsonb end,
           auprom_mt_test._t(e, 'advisor'), auprom_mt_test._strs(e -> 'crew'), auprom_mt_test._t(e, 'createdByName'), auprom_mt_test._a(e -> 'changes'),
           coalesce(auprom_mt_test._ts(e ->> 'at'), now())
    from jsonb_array_elements(auprom_mt_test._a(p_side -> 'history')) e where jsonb_typeof(e) = 'object';
  insert into auprom_mt_test.device_seats (garage_id, device_id, staff_name, nick, ip, at)
    select g, auprom_mt_test._t(e, 'deviceId'), auprom_mt_test._t(e, 'name'), auprom_mt_test._t(e, 'nick'), auprom_mt_test._t(e, 'ip'), coalesce(auprom_mt_test._ts(e ->> 'at'), now())
    from jsonb_array_elements(auprom_mt_test._a(p_side -> 'deviceSeats')) e
    where jsonb_typeof(e) = 'object' and auprom_mt_test._t(e, 'deviceId') <> ''
    on conflict do nothing;

  select jsonb_object_agg(t, n) into counts from (
    select 'customers' t, count(*) n from auprom_mt_test.customers where garage_id = g union all
    select 'vehicles', count(*) from auprom_mt_test.vehicles where garage_id = g union all
    select 'jobs', count(*) from auprom_mt_test.jobs where garage_id = g union all
    select 'claims', count(*) from auprom_mt_test.claims where garage_id = g union all
    select 'claim_lines', count(*) from auprom_mt_test.claim_lines where garage_id = g union all
    select 'staff', count(*) from auprom_mt_test.staff where garage_id = g union all
    select 'stock_items', count(*) from auprom_mt_test.stock_items where garage_id = g union all
    select 'stock_moves', count(*) from auprom_mt_test.stock_moves where garage_id = g union all
    select 'job_photos', count(*) from auprom_mt_test.job_photos where garage_id = g union all
    select 'job_print_docs', count(*) from auprom_mt_test.job_print_docs where garage_id = g union all
    select 'job_history', count(*) from auprom_mt_test.job_history where garage_id = g union all
    select 'duplicate_job_no', count(*) from auprom_mt_test.jobs where garage_id = g and duplicate_flag union all
    select 'skipped', skipped) s;
  insert into auprom_mt_test.import_batches (garage_id, source_owner_key, created_garage, counts)
  values (g, owner_key, true, counts) returning batch_id into batch;
  perform set_config('auprom_mt_test.importing', '', true);
  return batch;
end $$;

-- ย้อนการ import หนึ่งครั้ง: ลบอู่ที่ import สร้างพร้อมข้อมูลทั้งหมดของอู่นั้น (app_users ไม่ถูกลบ เพราะอาจใช้ร่วมกับอู่อื่น)
create or replace function auprom_mt_test.undo_import(p_batch uuid) returns uuid
language plpgsql security definer set search_path = pg_catalog, auprom_mt_test as $$
declare g uuid; created boolean;
begin
  select garage_id, created_garage into g, created from auprom_mt_test.import_batches where batch_id = p_batch;
  if g is null then raise exception 'undo_import: ไม่พบ batch %', p_batch; end if;
  if not created then raise exception 'undo_import: batch นี้ไม่ได้สร้างอู่ใหม่ ย้อนอัตโนมัติไม่ได้'; end if;
  perform set_config('auprom_mt_test.importing', 'on', true);
  delete from auprom_mt_test.garages where garage_id = g;
  perform set_config('auprom_mt_test.importing', '', true);
  return g;
end $$;

-- ───────── สิทธิ์ระดับ role ─────────
revoke all on schema auprom_mt_test from public, anon;
revoke all on all tables in schema auprom_mt_test from public, anon, authenticated;
revoke all on all functions in schema auprom_mt_test from public, anon, authenticated;
grant usage on schema auprom_mt_test to authenticated, service_role;
grant select, insert, update, delete on all tables in schema auprom_mt_test to authenticated, service_role;
revoke insert, update, delete on auprom_mt_test.audit_log, auprom_mt_test.import_batches from authenticated;
revoke insert, delete on auprom_mt_test.garages, auprom_mt_test.app_users from authenticated;
revoke update on auprom_mt_test.app_users from authenticated;
grant update (display_name) on auprom_mt_test.app_users to authenticated;
grant usage on all sequences in schema auprom_mt_test to service_role;
grant execute on function auprom_mt_test.current_user_id(), auprom_mt_test.active_garage_id(), auprom_mt_test.has_access(uuid, uuid, text[]),
  auprom_mt_test.has_job_read(uuid, uuid, uuid), auprom_mt_test.is_member(uuid), auprom_mt_test.shares_garage(uuid),
  auprom_mt_test.next_doc_no(uuid, uuid, text, text, integer), auprom_mt_test.create_garage(text, text, text, text) to authenticated, service_role;
grant execute on function auprom_mt_test.ensure_app_user(uuid, text, text), auprom_mt_test.import_garage_json(jsonb, text, text, jsonb),
  auprom_mt_test.undo_import(uuid) to service_role;

commit;
