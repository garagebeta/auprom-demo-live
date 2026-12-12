-- auprom_mt_demo: โครงสร้างหลายอู่ (multi-tenant) ของอู่พร้อม — ทุกตารางมี garage_id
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
  foreach r in array array['anon', 'auprom_demo_rls', 'service_role'] loop
    if not exists (select 1 from pg_roles where rolname = r) then missing := missing || ('role ' || r); end if;
  end loop;
  if array_length(missing, 1) > 0 then
    raise exception 'auprom_mt_demo abort: ขาด %', array_to_string(missing, ', ');
  end if;
  if 'auprom_mt_demo' in ('public', 'auprom', 'auprom_dev', 'auth', 'storage') then
    raise exception 'auprom_mt_demo abort: ห้ามใช้ชื่อ schema นี้';
  end if;
end
$guard$;

create schema if not exists auprom_mt_demo;

-- ───────── ฟังก์ชันพื้นฐาน ─────────
create or replace function auprom_mt_demo.touch_row() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  -- ระหว่าง import / บันทึกทั้งอู่จากแอป: เวลาแก้ไขมาจากข้อมูลต้นทางแล้ว ไม่ทับ
  if coalesce(current_setting('auprom_mt_demo.importing', true), '') = 'on' then return new; end if;
  if (to_jsonb(new) - 'updated_at' - 'version') is distinct from (to_jsonb(old) - 'updated_at' - 'version') then
    new.updated_at := now();
    new.version := old.version + 1;
  end if;
  return new;
end $$;

create or replace function auprom_mt_demo.forbid_garage_change() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if new.garage_id is distinct from old.garage_id then
    raise exception 'ห้ามย้ายแถวข้ามอู่ (garage_id % -> %) บนตาราง %', old.garage_id, new.garage_id, tg_table_name
      using errcode = '42501';
  end if;
  return new;
end $$;

-- ───────── ตัวตนกลาง ─────────
create table if not exists auprom_mt_demo.app_users (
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

-- ───────── ผู้ดูแลแพลตฟอร์ม (platform admin) ─────────
-- เจ้าของระบบและพีทเท่านั้นที่สร้างอู่ใหม่ได้ ไม่ผูกอู่ใด (ไม่มี garage_id) และไม่ได้สิทธิ์ดูข้อมูลอู่ใด ๆ โดยอัตโนมัติ
-- เพิ่ม/ถอนได้ทางเซิร์ฟเวอร์ (service_role) เท่านั้น ผ่านฟังก์ชัน grant_platform_admin / revoke_platform_admin
create table if not exists auprom_mt_demo.platform_admins (
  user_id    uuid primary key references auprom_mt_demo.app_users (user_id) on delete cascade,
  note       text not null default '',
  granted_at timestamptz not null default now()
);

-- ───────── อู่ (tenant) และสาขา ─────────
create table if not exists auprom_mt_demo.garages (
  garage_id         uuid primary key default gen_random_uuid(),
  slug              text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  name              text not null check (btrim(name) <> ''),
  phone             text not null default '',
  address           text not null default '',
  tax_id            text not null default '',
  owner_user_id     uuid references auprom_mt_demo.app_users (user_id),
  legacy_owner_key  text unique,                  -- ownerKey ของ garage.json เดิม (email:<อีเมล>) ใช้ตอนย้ายข้อมูล
  status            text not null default 'active' check (status in ('active', 'suspended', 'closed')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  version           integer not null default 1
);

create table if not exists auprom_mt_demo.branches (
  garage_id   uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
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
create unique index if not exists auprom_mt_demo_branches_code_uniq on auprom_mt_demo.branches (garage_id, code);
create unique index if not exists auprom_mt_demo_branches_one_main on auprom_mt_demo.branches (garage_id) where is_main;

-- สิทธิ์ของผู้ใช้ต่ออู่ (และต่อสาขา ถ้า branch_id ไม่ว่าง; ว่าง = ทุกสาขาของอู่นั้น)
-- viewer = อ่านอย่างเดียวจริง (RLS + server)  mechanic/contractor = เห็นเฉพาะใบงานที่ได้รับมอบหมาย (RLS)
create table if not exists auprom_mt_demo.memberships (
  garage_id     uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  membership_id uuid not null default gen_random_uuid(),
  user_id       uuid not null references auprom_mt_demo.app_users (user_id) on delete cascade,
  branch_id     uuid,
  role          text not null check (role in ('owner','manager','creator','accountant','advisor','qc_inspector','mechanic','contractor','viewer')),
  active        boolean not null default true,
  invited_by    uuid references auprom_mt_demo.app_users (user_id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  version       integer not null default 1,
  primary key (garage_id, membership_id),
  foreign key (garage_id, branch_id) references auprom_mt_demo.branches (garage_id, branch_id) on delete cascade,
  constraint memberships_owner_garage_wide check (role <> 'owner' or branch_id is null)
);
create unique index if not exists auprom_mt_demo_memberships_uniq
  on auprom_mt_demo.memberships (garage_id, user_id, role, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists auprom_mt_demo_memberships_user_idx on auprom_mt_demo.memberships (user_id) where active;

-- รายชื่อพนักงาน (เดิมเป็น list ชื่อใน shop) ผูกบัญชีผู้ใช้ได้ภายหลังผ่าน user_id
create table if not exists auprom_mt_demo.staff (
  garage_id    uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  staff_id     uuid not null default gen_random_uuid(),
  branch_id    uuid,
  display_name text not null check (btrim(display_name) <> ''),
  roles        text[] not null default '{}' check (roles <@ array['owner','manager','creator','accountant','advisor','qc_inspector','mechanic','contractor','viewer']::text[]),
  user_id      uuid references auprom_mt_demo.app_users (user_id) on delete set null,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  version      integer not null default 1,
  primary key (garage_id, staff_id),
  foreign key (garage_id, branch_id) references auprom_mt_demo.branches (garage_id, branch_id) on delete set null (branch_id)
);
create unique index if not exists auprom_mt_demo_staff_name_uniq on auprom_mt_demo.staff (garage_id, lower(btrim(display_name)));
create unique index if not exists auprom_mt_demo_staff_user_uniq on auprom_mt_demo.staff (garage_id, user_id) where user_id is not null;

-- ───────── ตั้งค่าอู่ / รายการอ้างอิง ─────────
create table if not exists auprom_mt_demo.garage_settings (
  garage_id        uuid primary key references auprom_mt_demo.garages (garage_id) on delete cascade,
  doc_settings     jsonb not null default '{}'::jsonb,  -- taxId, lineId, email, bankAccounts, intakeTerms (หัวเอกสารพิมพ์)
  repair_qc        text[] not null default '{}',
  pre_qc           text[] not null default '{}',
  updated_at       timestamptz not null default now(),
  version          integer not null default 1
);

-- การแจ้งเตือน: ระดับอู่ (user_id ว่าง) หรือรายคน
create table if not exists auprom_mt_demo.notification_settings (
  garage_id          uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  setting_id         uuid not null default gen_random_uuid(),
  user_id            uuid references auprom_mt_demo.app_users (user_id) on delete cascade,
  alert_lead_days    integer not null default 1 check (alert_lead_days between 0 and 30),
  browser_notify     boolean not null default false,
  show_qc_bell       boolean not null default true,
  dismissed_alerts   text[] not null default '{}',
  updated_at         timestamptz not null default now(),
  version            integer not null default 1,
  primary key (garage_id, setting_id)
);
create unique index if not exists auprom_mt_demo_notification_settings_uniq
  on auprom_mt_demo.notification_settings (garage_id, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table if not exists auprom_mt_demo.insurers (
  garage_id  uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  insurer_id uuid not null default gen_random_uuid(),
  name       text not null check (btrim(name) <> ''),
  position   integer not null default 0,
  active     boolean not null default true,
  primary key (garage_id, insurer_id)
);
create unique index if not exists auprom_mt_demo_insurers_uniq on auprom_mt_demo.insurers (garage_id, lower(btrim(name)));

create table if not exists auprom_mt_demo.car_brands (
  garage_id uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  brand_id  uuid not null default gen_random_uuid(),
  name      text not null check (btrim(name) <> ''),
  position  integer not null default 0,
  primary key (garage_id, brand_id)
);
create unique index if not exists auprom_mt_demo_car_brands_uniq on auprom_mt_demo.car_brands (garage_id, lower(btrim(name)));

create table if not exists auprom_mt_demo.part_catalog (
  garage_id uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  part_id   uuid not null default gen_random_uuid(),
  name      text not null check (btrim(name) <> ''),
  position  integer not null default 0,
  primary key (garage_id, part_id)
);
create unique index if not exists auprom_mt_demo_part_catalog_uniq on auprom_mt_demo.part_catalog (garage_id, lower(btrim(name)));

-- ───────── ลูกค้า รถ บัญชีดำ (ใช้ร่วมทุกสาขาของอู่เดียวกัน) ─────────
create table if not exists auprom_mt_demo.customers (
  garage_id   uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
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
create unique index if not exists auprom_mt_demo_customers_legacy_uniq on auprom_mt_demo.customers (garage_id, legacy_id) where legacy_id is not null;
create index if not exists auprom_mt_demo_customers_phone_idx on auprom_mt_demo.customers (garage_id, phone) where phone <> '';

create table if not exists auprom_mt_demo.vehicles (
  garage_id   uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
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
  foreign key (garage_id, customer_id) references auprom_mt_demo.customers (garage_id, customer_id) on delete set null (customer_id)
);
create unique index if not exists auprom_mt_demo_vehicles_plate_uniq on auprom_mt_demo.vehicles (garage_id, plate_key) where plate_key <> '';

create table if not exists auprom_mt_demo.blacklist_entries (
  garage_id  uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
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
create table if not exists auprom_mt_demo.job_counters (
  garage_id   uuid not null,
  branch_id   uuid not null,
  doc_type    text not null check (doc_type in ('job','intake','invoice','quote','job_sheet','receipt')),
  prefix      text not null,                     -- เช่น OP-2612- (เลขรัน reset ตาม prefix)
  last_number integer not null default 0 check (last_number >= 0),
  updated_at  timestamptz not null default now(),
  version     integer not null default 1,
  primary key (garage_id, branch_id, doc_type, prefix),
  foreign key (garage_id, branch_id) references auprom_mt_demo.branches (garage_id, branch_id) on delete cascade
);

create table if not exists auprom_mt_demo.jobs (
  garage_id        uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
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
  foreign key (garage_id, branch_id) references auprom_mt_demo.branches (garage_id, branch_id),
  foreign key (garage_id, customer_id) references auprom_mt_demo.customers (garage_id, customer_id),
  foreign key (garage_id, vehicle_id) references auprom_mt_demo.vehicles (garage_id, vehicle_id)
);
create unique index if not exists auprom_mt_demo_jobs_no_per_branch on auprom_mt_demo.jobs (garage_id, branch_id, job_no) where job_no <> '' and not duplicate_flag;
create unique index if not exists auprom_mt_demo_jobs_legacy_uniq on auprom_mt_demo.jobs (garage_id, legacy_id) where legacy_id is not null;
create index if not exists auprom_mt_demo_jobs_status_idx on auprom_mt_demo.jobs (garage_id, branch_id, status);
create index if not exists auprom_mt_demo_jobs_customer_idx on auprom_mt_demo.jobs (garage_id, customer_id);
create index if not exists auprom_mt_demo_jobs_vehicle_idx on auprom_mt_demo.jobs (garage_id, vehicle_id);

-- ผู้รับผิดชอบใบงาน (ใช้กับ RLS ของช่าง/ผู้รับเหมา: เห็นเฉพาะงานที่มีชื่อตัวเอง)
create table if not exists auprom_mt_demo.job_assignments (
  garage_id     uuid not null,
  branch_id     uuid not null,
  job_id        uuid not null,
  assignment_id uuid not null default gen_random_uuid(),
  staff_id      uuid not null,
  duty          text not null check (duty in ('advisor','mechanic','labor','qc')),
  primary key (garage_id, assignment_id),
  unique (garage_id, job_id, staff_id, duty),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade,
  foreign key (garage_id, staff_id) references auprom_mt_demo.staff (garage_id, staff_id) on delete cascade
);
create index if not exists auprom_mt_demo_job_assignments_staff_idx on auprom_mt_demo.job_assignments (garage_id, staff_id);

create table if not exists auprom_mt_demo.job_work_lines (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  line_id   uuid not null default gen_random_uuid(),
  legacy_id text,
  position  integer not null default 0,
  text      text not null default '',
  primary key (garage_id, line_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);

create table if not exists auprom_mt_demo.claims (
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
  position         integer not null default 0,     -- ลำดับเคลมในใบงาน
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  version          integer not null default 1,
  primary key (garage_id, claim_id),
  unique (garage_id, branch_id, claim_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);
create index if not exists auprom_mt_demo_claims_job_idx on auprom_mt_demo.claims (garage_id, job_id);
create index if not exists auprom_mt_demo_claims_no_idx on auprom_mt_demo.claims (garage_id, claim_no) where claim_no <> '';

create table if not exists auprom_mt_demo.claim_lines (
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
  foreign key (garage_id, branch_id, claim_id) references auprom_mt_demo.claims (garage_id, branch_id, claim_id) on update cascade on delete cascade
);
-- ลำดับบรรทัดตามต้นทาง (บรรทัดค่าแรง/อะไหล่ใช้เลข no ซ้ำกันได้ จึงเรียงด้วย line_no อย่างเดียวไม่ได้)
alter table auprom_mt_demo.claim_lines add column if not exists position integer not null default 0;

create table if not exists auprom_mt_demo.job_damages (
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
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade,
  foreign key (garage_id, claim_id) references auprom_mt_demo.claims (garage_id, claim_id) on delete set null (claim_id)
);

create table if not exists auprom_mt_demo.job_labor_lines (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  line_id   uuid not null default gen_random_uuid(),
  dept      text not null check (dept in ('knock','putty','paint','polish','contract')),
  amount    numeric(14,2) not null default 0,
  days      numeric(8,2) not null default 0,
  names     text[] not null default '{}',
  position  integer not null default 0,
  primary key (garage_id, line_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);

-- partLines (อะไหล่) และ cashLines (งานเงินสดแปะบนใบประกัน)
create table if not exists auprom_mt_demo.job_part_lines (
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
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);

create table if not exists auprom_mt_demo.job_qc_items (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  item_id   uuid not null default gen_random_uuid(),
  legacy_id text,                                 -- id เดิมในแอป (คงไว้ให้แอปอ้างอิงได้หลังบันทึก)
  phase     text not null check (phase in ('pre','repair')),
  label     text not null default '',
  result    text not null default 'pending' check (result in ('pending','ok','fail')),
  note      text not null default '',
  position  integer not null default 0,
  primary key (garage_id, item_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);

-- เงินนัดชำระ (installments) และรายการเงินอื่น (charges / extras / oldDamages)
create table if not exists auprom_mt_demo.job_installments (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  installment_id uuid not null default gen_random_uuid(),
  legacy_id text,
  amount    numeric(14,2) not null default 0,
  due_at    text not null default '',
  paid_at   text not null default '',
  note      text not null default '',
  position  integer not null default 0,
  primary key (garage_id, installment_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);

create table if not exists auprom_mt_demo.job_money_notes (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  note_id   uuid not null default gen_random_uuid(),
  legacy_id text,
  claim_id  uuid,
  category  text not null check (category in ('charge','extra','old_damage')),
  label     text not null default '',
  amount    numeric(14,2) not null default 0,
  collected_at text not null default '',
  position  integer not null default 0,
  primary key (garage_id, note_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade,
  foreign key (garage_id, claim_id) references auprom_mt_demo.claims (garage_id, claim_id) on delete cascade
);

-- ไฟล์/รูป: ตัวไฟล์อยู่ Storage ใต้ garages/<garage_id>/ เท่านั้น (บังคับด้วย check)
create table if not exists auprom_mt_demo.media (
  garage_id    uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  media_id     uuid not null default gen_random_uuid(),
  legacy_ref   text,
  storage_path text not null,
  mime         text not null default '',
  bytes        bigint,
  created_at   timestamptz not null default now(),
  primary key (garage_id, media_id),
  constraint media_path_in_garage check (storage_path like 'garages/' || garage_id::text || '/%' and storage_path not like '%..%')
);
create unique index if not exists auprom_mt_demo_media_legacy_uniq on auprom_mt_demo.media (garage_id, legacy_ref) where legacy_ref is not null;

create table if not exists auprom_mt_demo.job_photos (
  garage_id uuid not null, branch_id uuid not null, job_id uuid not null,
  photo_id  uuid not null default gen_random_uuid(),
  album     text not null check (album in ('intake','after','parts','damage','claim')),
  damage_id uuid,
  claim_id  uuid,
  media_id  uuid,
  ref       text not null default '',               -- ค่าเดิม (media:<id> หรือ URL) เก็บไว้ระหว่างย้าย
  position  integer not null default 0,
  primary key (garage_id, photo_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade,
  foreign key (garage_id, damage_id) references auprom_mt_demo.job_damages (garage_id, damage_id) on delete cascade,
  foreign key (garage_id, claim_id) references auprom_mt_demo.claims (garage_id, claim_id) on delete cascade,
  foreign key (garage_id, media_id) references auprom_mt_demo.media (garage_id, media_id) on delete set null (media_id)
);

create table if not exists auprom_mt_demo.job_documents (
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
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade,
  foreign key (garage_id, media_id) references auprom_mt_demo.media (garage_id, media_id) on delete set null (media_id)
);

-- เอกสารพิมพ์ 4 แบบของใบงาน: ใบรับรถ ใบแจ้งหนี้ ใบเสนอราคา ใบ Job (เลขเอกสารห้ามซ้ำในสาขาเดียวกัน)
create table if not exists auprom_mt_demo.job_print_docs (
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
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade on delete cascade
);
create unique index if not exists auprom_mt_demo_job_print_docs_no_uniq on auprom_mt_demo.job_print_docs (garage_id, branch_id, doc_type, doc_no) where doc_no <> '';

-- ───────── เงิน (ผูกสาขา) ─────────
-- direction: refund/expense = เงินออก (out) ที่เหลือ = เงินเข้า (in)
create table if not exists auprom_mt_demo.payments (
  garage_id  uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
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
  recorded_by uuid references auprom_mt_demo.app_users (user_id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version    integer not null default 1,
  primary key (garage_id, payment_id),
  foreign key (garage_id, branch_id) references auprom_mt_demo.branches (garage_id, branch_id),
  foreign key (garage_id, branch_id, job_id) references auprom_mt_demo.jobs (garage_id, branch_id, job_id) on update cascade,
  foreign key (garage_id, branch_id, claim_id) references auprom_mt_demo.claims (garage_id, branch_id, claim_id) on update cascade,
  constraint payments_direction_kind check ((kind in ('refund','expense')) = (direction = 'out')),
  constraint payments_claim_needs_job check (claim_id is null or job_id is not null)
);
create index if not exists auprom_mt_demo_payments_day_idx on auprom_mt_demo.payments (garage_id, branch_id, paid_at);

create table if not exists auprom_mt_demo.cash_closings (
  garage_id  uuid not null,
  branch_id  uuid not null,
  closing_id uuid not null default gen_random_uuid(),
  day        date not null,
  opening_amount numeric(14,2) not null default 0,
  counted_amount numeric(14,2),
  note       text not null default '',
  closed_by  uuid references auprom_mt_demo.app_users (user_id),
  closed_at  timestamptz,
  updated_at timestamptz not null default now(),
  version    integer not null default 1,
  primary key (garage_id, closing_id),
  unique (garage_id, branch_id, day),
  foreign key (garage_id, branch_id) references auprom_mt_demo.branches (garage_id, branch_id) on delete cascade
);

-- ───────── สต็อก (ผูกสาขา) ─────────
create table if not exists auprom_mt_demo.stock_items (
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
  position  integer not null default 0,            -- ลำดับในรายการของแอป
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version   integer not null default 1,
  primary key (garage_id, item_id),
  unique (garage_id, branch_id, item_id),
  foreign key (garage_id, branch_id) references auprom_mt_demo.branches (garage_id, branch_id) on delete cascade
);
create unique index if not exists auprom_mt_demo_stock_items_sku_uniq on auprom_mt_demo.stock_items (garage_id, branch_id, lower(sku)) where sku <> '';
create unique index if not exists auprom_mt_demo_stock_items_legacy_uniq on auprom_mt_demo.stock_items (garage_id, legacy_id) where legacy_id is not null;

-- kind in/out: qty > 0 ; adjust: qty >= 0 คือ "ยอดคงเหลือใหม่"
create table if not exists auprom_mt_demo.stock_moves (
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
  recorded_by uuid references auprom_mt_demo.app_users (user_id),
  primary key (garage_id, move_id),
  foreign key (garage_id, branch_id, item_id) references auprom_mt_demo.stock_items (garage_id, branch_id, item_id) on delete cascade,
  -- ใบงานอยู่สาขาอื่นได้ (ยืมอะไหล่ข้ามสาขา) แต่ต้องเป็นอู่เดียวกัน
  foreign key (garage_id, job_id) references auprom_mt_demo.jobs (garage_id, job_id) on delete set null (job_id),
  constraint stock_moves_qty check ((kind = 'adjust' and qty >= 0) or (kind <> 'adjust' and qty > 0))
);
create index if not exists auprom_mt_demo_stock_moves_item_idx on auprom_mt_demo.stock_moves (garage_id, item_id, at);

-- ───────── ประวัติ / audit / อุปกรณ์ / การ import ─────────
create table if not exists auprom_mt_demo.job_history (
  garage_id  uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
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
  foreign key (garage_id, job_id) references auprom_mt_demo.jobs (garage_id, job_id) on delete set null (job_id),
  foreign key (garage_id, branch_id) references auprom_mt_demo.branches (garage_id, branch_id) on delete set null (branch_id)
);
create index if not exists auprom_mt_demo_job_history_at_idx on auprom_mt_demo.job_history (garage_id, at desc);
-- id ใบงานเดิม (ตัวอักษร) — รายการประวัติของใบงานที่ถูกลบแล้วยังบอกได้ว่าเป็นใบไหน
alter table auprom_mt_demo.job_history add column if not exists job_legacy_id text not null default '';
create unique index if not exists auprom_mt_demo_job_history_legacy_uq on auprom_mt_demo.job_history (garage_id, legacy_id) where legacy_id is not null;

create table if not exists auprom_mt_demo.audit_log (
  garage_id  uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  audit_id   bigint generated always as identity,
  table_name text not null,
  action     text not null check (action in ('insert','update','delete')),
  row_key    jsonb not null,
  changed    jsonb,
  actor_user_id uuid,
  at         timestamptz not null default now(),
  primary key (garage_id, audit_id)
);

create table if not exists auprom_mt_demo.device_seats (
  garage_id  uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  seat_id    uuid not null default gen_random_uuid(),
  device_id  text not null,
  staff_name text not null default '',
  nick       text not null default '',
  ip         text not null default '',
  at         timestamptz not null default now(),
  primary key (garage_id, seat_id),
  unique (garage_id, device_id)
);

create table if not exists auprom_mt_demo.import_batches (
  garage_id        uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  batch_id         uuid not null default gen_random_uuid(),
  source_owner_key text not null default '',
  created_garage   boolean not null default true,
  counts           jsonb not null default '{}'::jsonb,
  imported_at      timestamptz not null default now(),
  primary key (garage_id, batch_id),
  unique (batch_id)
);

-- ───────── คอนโซลผู้ดูแลแพลตฟอร์ม (เว็บ Developer แยก) ─────────
-- บันทึกทุกการกระทำของผู้ดูแลแพลตฟอร์ม (ใคร/เมื่อไร/ทำอะไร/อู่ไหน) — เขียนผ่านฟังก์ชัน platform_* เท่านั้น
-- ไม่มี FK ไปที่ garages: บันทึกยังอยู่แม้อู่ถูกลบ (ระดับแพลตฟอร์ม เหมือน platform_admins จึงไม่มี garage_id not null)
create table if not exists auprom_mt_demo.platform_audit (
  audit_id      bigint generated always as identity primary key,
  actor_user_id uuid,
  actor_email   text not null default '',
  action        text not null check (btrim(action) <> ''),
  garage_id     uuid,
  garage_slug   text not null default '',
  detail        jsonb not null default '{}'::jsonb,
  ip            text not null default '',
  at            timestamptz not null default now()
);
create index if not exists auprom_mt_demo_platform_audit_at_idx on auprom_mt_demo.platform_audit (at desc);
create index if not exists auprom_mt_demo_platform_audit_garage_idx on auprom_mt_demo.platform_audit (garage_id, at desc);

-- สำรองข้อมูลทั้งอู่ (เวอร์ชัน) ที่ผู้ดูแลกดสร้างจากคอนโซล — กู้คืนได้ (ต้องพิมพ์ slug ยืนยัน)
create table if not exists auprom_mt_demo.platform_snapshots (
  garage_id        uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  snapshot_id      uuid not null default gen_random_uuid(),
  name             text not null,
  note             text not null default '',
  doc              jsonb not null,
  job_count        integer not null default 0,
  customer_count   integer not null default 0,
  bytes            bigint not null default 0,
  created_by       uuid,
  created_by_email text not null default '',
  at               timestamptz not null default now(),
  primary key (garage_id, snapshot_id)
);
create index if not exists auprom_mt_demo_platform_snapshots_at_idx on auprom_mt_demo.platform_snapshots (garage_id, at desc);

-- คอลัมน์ที่เพิ่มหลังรอบแรก: CREATE TABLE IF NOT EXISTS ไม่เติมคอลัมน์ในตารางที่มีอยู่แล้ว จึงใส่ ADD COLUMN ไว้ตรงนี้ (รันซ้ำได้)
alter table auprom_mt_demo.claims add column if not exists position integer not null default 0;
alter table auprom_mt_demo.job_qc_items add column if not exists legacy_id text;
alter table auprom_mt_demo.job_installments add column if not exists legacy_id text;
alter table auprom_mt_demo.job_money_notes add column if not exists legacy_id text;
alter table auprom_mt_demo.stock_items add column if not exists position integer not null default 0;
-- จำนวนรูปสูงสุดต่อใบงาน (รายอู่) : รูปเอกสาร / รูปความเสียหาย — เจ้าของอู่และคอนโซลผู้ดูแลระบบแก้ได้ ; จำกัดเฉพาะการเพิ่ม ไม่ลบรูปเดิม
alter table auprom_mt_demo.garages add column if not exists photo_limit_doc integer not null default 20 check (photo_limit_doc between 1 and 500);
alter table auprom_mt_demo.garages add column if not exists photo_limit_damage integer not null default 40 check (photo_limit_damage between 1 and 500);

-- ───────── บัญชี (เอกสารขาย / รับชำระ / ภาษีซื้อ / ลายเซ็น) ─────────
-- ไม่ผูก FK กับใบงาน/ลูกค้า/สต็อก เพราะแอปบันทึกทั้งอู่แบบลบแล้วสร้างใหม่ — อ้างใบงานด้วยรหัสในแอป (job_ref)
-- และเก็บสำเนาข้อมูลผู้ขาย/ผู้ซื้อ/รถ ณ วันออกเอกสาร (เอกสารที่ออกแล้วต้องไม่เปลี่ยนตามข้อมูลลูกค้าที่แก้ภายหลัง)
-- เขียนได้ผ่านฟังก์ชัน app_acct_* เท่านั้น (RLS เขียนตรง = false) ; เอกสาร/รับเงิน/ภาษีซื้อ แก้ไม่ได้ ยกเลิกได้อย่างเดียว
create table if not exists auprom_mt_demo.acct_settings (
  garage_id          uuid primary key references auprom_mt_demo.garages (garage_id) on delete cascade,
  legal_name         text not null default '',
  branch_kind        text not null default 'hq' check (branch_kind in ('hq','branch')),
  branch_no          text not null default '' check (branch_no ~ '^[0-9]{0,5}$'),
  tax_id             text not null default '' check (tax_id ~ '^([0-9]{13})?$'),
  address            text not null default '',
  phone              text not null default '',
  vat_registered     boolean not null default false,
  vat_rate           numeric(5,2) not null default 7 check (vat_rate between 0 and 30),
  prices_include_vat boolean not null default false,
  promptpay_id       text not null default '' check (promptpay_id ~ '^([0-9]{10}|[0-9]{13}|[0-9]{15})?$'),
  wht_default_rate   numeric(5,2) not null default 3 check (wht_default_rate between 0 and 15),
  warranty_text      text not null default '',
  doc_formats        jsonb not null default '{}'::jsonb,
  updated_at         timestamptz not null default now(),
  version            integer not null default 1
);
-- ใบลดหนี้อ้างใบกำกับภาษีอย่างย่อได้หรือไม่ (เจ้าของเลือกต่ออู่ ; ค่าเริ่มต้น = ไม่ได้) — เพิ่มคอลัมน์อย่างเดียว
alter table auprom_mt_demo.acct_settings add column if not exists cn_allow_abbreviated boolean not null default false;

-- ข้อมูลภาษีของลูกค้า (บุคคล / นิติบุคคล / บริษัทประกัน) ; ref = รหัสลูกค้าในแอป (ว่างได้ เช่น บริษัทประกัน)
create table if not exists auprom_mt_demo.acct_parties (
  garage_id     uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  party_id      uuid not null default gen_random_uuid(),
  kind          text not null default 'person' check (kind in ('person','company','insurer')),
  ref           text not null default '',
  name          text not null check (btrim(name) <> ''),
  tax_id        text not null default '' check (tax_id ~ '^([0-9]{13})?$'),
  branch_kind   text not null default 'hq' check (branch_kind in ('hq','branch')),
  branch_no     text not null default '' check (branch_no ~ '^[0-9]{0,5}$'),
  address       text not null default '',
  phone         text not null default '',
  email         text not null default '',
  credit_days   integer not null default 0 check (credit_days between 0 and 365),
  required_docs text[] not null default '{}',
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  version       integer not null default 1,
  primary key (garage_id, party_id)
);
create unique index if not exists auprom_mt_demo_acct_parties_ref_uniq on auprom_mt_demo.acct_parties (garage_id, ref) where ref <> '';
create unique index if not exists auprom_mt_demo_acct_parties_insurer_uniq on auprom_mt_demo.acct_parties (garage_id, lower(btrim(name))) where kind = 'insurer';

-- เลขเอกสารต่อเนื่อง ต่ออู่ ต่อประเภท ต่องวด (จองในธุรกรรมเดียวกับการออกเอกสาร: ล้มเหลว = เลขไม่ถูกใช้ จึงไม่มีเลขขาด)
create table if not exists auprom_mt_demo.acct_counters (
  garage_id   uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  doc_type    text not null,
  period_key  text not null,
  last_number integer not null default 0 check (last_number >= 0),
  primary key (garage_id, doc_type, period_key)
);

create table if not exists auprom_mt_demo.acct_documents (
  garage_id          uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  doc_id             uuid not null default gen_random_uuid(),
  doc_type           text not null check (doc_type in ('quotation','invoice','tax_invoice_abb','tax_invoice','receipt','credit_note','debit_note')),
  doc_no             text not null check (btrim(doc_no) <> ''),
  period_key         text not null default '',
  seq                integer not null check (seq > 0),
  issue_date         date not null,
  due_date           date,
  status             text not null default 'issued' check (status in ('issued','cancelled')),
  job_ref            text not null default '',
  job_no             text not null default '',
  party_id           uuid,
  party_kind         text not null default 'person' check (party_kind in ('person','company','insurer')),
  buyer              jsonb not null default '{}'::jsonb,
  seller             jsonb not null default '{}'::jsonb,
  vehicle            jsonb not null default '{}'::jsonb,
  lines              jsonb not null default '[]'::jsonb,
  ref_doc_id         uuid,
  ref_doc            jsonb not null default '{}'::jsonb,
  root_doc_id        uuid not null,             -- เอกสารตั้งหนี้ (ใบแจ้งหนี้ / ใบกำกับภาษีที่ไม่อ้างใบแจ้งหนี้) ที่เอกสารนี้สังกัด
  vat_registered     boolean not null,
  prices_include_vat boolean not null,
  vat_rate           numeric(5,2) not null,
  sum_labor          numeric(14,2) not null default 0,
  sum_parts          numeric(14,2) not null default 0,
  sum_other          numeric(14,2) not null default 0,
  discount           numeric(14,2) not null default 0,
  base_amount        numeric(14,2) not null default 0,
  vat_amount         numeric(14,2) not null default 0,
  total              numeric(14,2) not null default 0,
  combined_receipt   boolean not null default false,
  warranty           text not null default '',
  reason             text not null default '',
  note               text not null default '',
  content_hash       text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  created_by         uuid references auprom_mt_demo.app_users (user_id),
  created_by_email   text not null default '',
  created_at         timestamptz not null default now(),
  cancelled_at       timestamptz,
  cancelled_by_email text not null default '',
  cancel_reason      text not null default '',
  primary key (garage_id, doc_id),
  unique (garage_id, doc_type, doc_no),
  unique (garage_id, doc_type, period_key, seq),
  foreign key (garage_id, ref_doc_id) references auprom_mt_demo.acct_documents (garage_id, doc_id),
  foreign key (garage_id, party_id) references auprom_mt_demo.acct_parties (garage_id, party_id),
  constraint acct_documents_cancel check ((status = 'cancelled') = (cancelled_at is not null)),
  constraint acct_documents_sum check (total = base_amount + vat_amount)
);
create index if not exists auprom_mt_demo_acct_documents_date_idx on auprom_mt_demo.acct_documents (garage_id, issue_date);
create index if not exists auprom_mt_demo_acct_documents_root_idx on auprom_mt_demo.acct_documents (garage_id, root_doc_id);
create index if not exists auprom_mt_demo_acct_documents_job_idx on auprom_mt_demo.acct_documents (garage_id, job_ref) where job_ref <> '';
-- ยกเลิกแล้วออกใบใหม่ (ใบกำกับภาษีเต็มรูป): ใบใหม่ชี้ใบที่ถูกยกเลิก (เพิ่มคอลัมน์เท่านั้น ไม่แก้ข้อมูลเดิม)
alter table auprom_mt_demo.acct_documents add column if not exists replaces_doc_id uuid;
alter table auprom_mt_demo.acct_documents add column if not exists replaces_doc_no text not null default '';

-- รับชำระ: settle_amount = ยอดที่ตัดหนี้ = เงินที่ได้รับ (amount) + ภาษีหัก ณ ที่จ่าย (wht_amount)
create table if not exists auprom_mt_demo.acct_payments (
  garage_id           uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  payment_id          uuid not null default gen_random_uuid(),
  doc_id              uuid,
  root_doc_id         uuid,
  kind                text not null default 'payment' check (kind in ('payment','deposit')),
  method              text not null check (method in ('cash','transfer','promptpay','card','cheque')),
  settle_amount       numeric(14,2) not null check (settle_amount > 0),
  amount              numeric(14,2) not null check (amount >= 0),
  wht_rate            numeric(5,2) not null default 0 check (wht_rate between 0 and 15),
  wht_base            numeric(14,2) not null default 0 check (wht_base >= 0),
  wht_amount          numeric(14,2) not null default 0 check (wht_amount >= 0),
  wht_cert_no         text not null default '',
  paid_on             date not null,
  reference           text not null default '',
  note                text not null default '',
  job_ref             text not null default '',
  payer_name          text not null default '',
  party_kind          text not null default 'person' check (party_kind in ('person','company','insurer')),
  deposit_tax_invoice boolean not null default false,
  recorded_by         uuid references auprom_mt_demo.app_users (user_id),
  recorded_by_email   text not null default '',
  created_at          timestamptz not null default now(),
  voided_at           timestamptz,
  voided_by_email     text not null default '',
  void_reason         text not null default '',
  primary key (garage_id, payment_id),
  foreign key (garage_id, doc_id) references auprom_mt_demo.acct_documents (garage_id, doc_id),
  foreign key (garage_id, root_doc_id) references auprom_mt_demo.acct_documents (garage_id, doc_id),
  constraint acct_payments_sum check (amount + wht_amount = settle_amount),
  constraint acct_payments_doc check (kind = 'deposit' or doc_id is not null),
  constraint acct_payments_root check ((doc_id is null) = (root_doc_id is null))
);
create index if not exists auprom_mt_demo_acct_payments_root_idx on auprom_mt_demo.acct_payments (garage_id, root_doc_id);
create index if not exists auprom_mt_demo_acct_payments_day_idx on auprom_mt_demo.acct_payments (garage_id, paid_on);

-- ใบกำกับภาษีค่ามัดจำ: ผูกเงินมัดจำ (ที่เลือก "ออกใบกำกับภาษีตอนรับมัดจำ") กับใบกำกับภาษีที่ออกให้
-- ตารางแยก เพราะแถวรับเงิน/เอกสารแก้ไม่ได้ ; ใช้ตัดยอดมัดจำนี้ออกจากรายงานภาษีขายของใบกำกับภาษีใบสุดท้าย (กัน VAT ซ้ำ)
create table if not exists auprom_mt_demo.acct_deposit_tax (
  garage_id   uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  payment_id  uuid not null,
  doc_id      uuid not null,
  created_at  timestamptz not null default now(),
  primary key (garage_id, payment_id),
  foreign key (garage_id, payment_id) references auprom_mt_demo.acct_payments (garage_id, payment_id) on delete cascade,
  foreign key (garage_id, doc_id) references auprom_mt_demo.acct_documents (garage_id, doc_id) on delete cascade
);
create index if not exists auprom_mt_demo_acct_deposit_tax_doc_idx on auprom_mt_demo.acct_deposit_tax (garage_id, doc_id);

-- จำนวนเดือนจากเดือนของ d1 ถึงเดือนของ d2
create or replace function auprom_mt_demo._acct_months_since(d1 date, d2 date) returns int
language sql immutable set search_path = pg_catalog as $$
  select (extract(year from d2)::int * 12 + extract(month from d2)::int) - (extract(year from d1)::int * 12 + extract(month from d1)::int)
$$;

-- ใบกำกับภาษีซื้อที่อู่ได้รับ (เช่น ซื้ออะไหล่) สำหรับรายงานภาษีซื้อ ; claim_period = เดือนภาษีที่ขอใช้สิทธิ์
create table if not exists auprom_mt_demo.acct_purchases (
  garage_id        uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  purchase_id      uuid not null default gen_random_uuid(),
  supplier_name    text not null check (btrim(supplier_name) <> ''),
  supplier_tax_id  text not null default '' check (supplier_tax_id ~ '^([0-9]{13})?$'),
  supplier_branch  text not null default '',
  invoice_no       text not null check (btrim(invoice_no) <> ''),
  invoice_date     date not null,
  claim_period     text not null check (claim_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  description      text not null default '',
  base_amount      numeric(14,2) not null check (base_amount >= 0),
  vat_amount       numeric(14,2) not null check (vat_amount >= 0),
  total            numeric(14,2) not null,
  created_by       uuid references auprom_mt_demo.app_users (user_id),
  created_by_email text not null default '',
  created_at       timestamptz not null default now(),
  voided_at        timestamptz,
  voided_by_email  text not null default '',
  void_reason      text not null default '',
  primary key (garage_id, purchase_id),
  constraint acct_purchases_sum check (total = base_amount + vat_amount)
);
create unique index if not exists auprom_mt_demo_acct_purchases_uniq on auprom_mt_demo.acct_purchases (garage_id, supplier_tax_id, lower(btrim(invoice_no))) where voided_at is null;

-- ลายเซ็นบนจอ (ไม่ใช่ลายมือชื่อดิจิทัลที่มีใบรับรอง) : เก็บรูป PNG + ชื่อ/บทบาทผู้เซ็น + เวลา + sha256 ของเนื้อหาเอกสาร ณ ตอนเซ็น
create table if not exists auprom_mt_demo.acct_signatures (
  garage_id         uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  signature_id      uuid not null default gen_random_uuid(),
  target_kind       text not null check (target_kind in ('document','job_intake','job_handover')),
  target_id         text not null check (btrim(target_id) <> ''),
  signer_role       text not null check (signer_role in ('customer','staff')),
  signer_name       text not null check (btrim(signer_name) <> ''),
  image_data        text not null check (image_data = '' or (image_data like 'data:image/png;base64,%' and length(image_data) <= 400000)),
  content_hash      text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  signed_at         timestamptz not null default now(),
  recorded_by       uuid references auprom_mt_demo.app_users (user_id),
  recorded_by_email text not null default '',
  primary key (garage_id, signature_id)
);
create index if not exists auprom_mt_demo_acct_signatures_target_idx on auprom_mt_demo.acct_signatures (garage_id, target_kind, target_id);

-- ใบสำคัญจ่าย (เงินที่อู่จ่ายออก: ค่าใช้จ่าย ซื้อของ จ่ายคนที่ไม่ออกใบเสร็จ) — ออกแล้วแก้ไม่ได้ ยกเลิกได้ (เก็บเลขที่ไว้)
-- payer = ข้อมูลอู่ ณ วันออก ; wht_base = ยอดก่อน VAT ; net_paid = ยอดรวม − ภาษีหัก ณ ที่จ่าย ; purchase_id = ผูกรายการภาษีซื้อ (ถ้ามี)
create table if not exists auprom_mt_demo.acct_vouchers (
  garage_id        uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  voucher_id       uuid not null default gen_random_uuid(),
  doc_no           text not null check (btrim(doc_no) <> ''),
  period_key       text not null default '',
  seq              integer not null check (seq > 0),
  issue_date       date not null,
  payer            jsonb not null default '{}'::jsonb,
  payee            jsonb not null default '{}'::jsonb,
  lines            jsonb not null default '[]'::jsonb,
  total            numeric(14,2) not null check (total > 0),
  vat_amount       numeric(14,2) not null default 0 check (vat_amount >= 0),
  method           text not null check (method in ('cash','transfer','cheque')),
  reference        text not null default '',
  wht_rate         numeric(5,2) not null default 0 check (wht_rate between 0 and 15),
  wht_base         numeric(14,2) not null default 0 check (wht_base >= 0),
  wht_amount       numeric(14,2) not null default 0 check (wht_amount >= 0),
  net_paid         numeric(14,2) not null check (net_paid >= 0),
  note             text not null default '',
  purchase_id      uuid,
  content_hash     text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  created_by       uuid references auprom_mt_demo.app_users (user_id),
  created_by_email text not null default '',
  created_at       timestamptz not null default now(),
  voided_at        timestamptz,
  voided_by_email  text not null default '',
  void_reason      text not null default '',
  primary key (garage_id, voucher_id),
  unique (garage_id, doc_no),
  unique (garage_id, period_key, seq),
  foreign key (garage_id, purchase_id) references auprom_mt_demo.acct_purchases (garage_id, purchase_id),
  constraint acct_vouchers_net check (net_paid = total - wht_amount)
);
create index if not exists auprom_mt_demo_acct_vouchers_date_idx on auprom_mt_demo.acct_vouchers (garage_id, issue_date);
create index if not exists auprom_mt_demo_acct_vouchers_purchase_idx on auprom_mt_demo.acct_vouchers (garage_id, purchase_id) where purchase_id is not null;

-- ลายเซ็นบนจอของใบสำคัญจ่าย: ผู้จ่ายเงิน / ผู้รับเงิน / ผู้อนุมัติ (ตารางแยกจาก acct_signatures เพื่อไม่แก้ constraint เดิม)
create table if not exists auprom_mt_demo.acct_voucher_signatures (
  garage_id         uuid not null references auprom_mt_demo.garages (garage_id) on delete cascade,
  signature_id      uuid not null default gen_random_uuid(),
  voucher_id        uuid not null,
  signer_role       text not null check (signer_role in ('payer','payee','approver')),
  signer_name       text not null check (btrim(signer_name) <> ''),
  image_data        text not null check (image_data = '' or (image_data like 'data:image/png;base64,%' and length(image_data) <= 400000)),
  content_hash      text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  signed_at         timestamptz not null default now(),
  recorded_by       uuid references auprom_mt_demo.app_users (user_id),
  recorded_by_email text not null default '',
  primary key (garage_id, signature_id),
  foreign key (garage_id, voucher_id) references auprom_mt_demo.acct_vouchers (garage_id, voucher_id) on delete cascade
);
create index if not exists auprom_mt_demo_acct_voucher_sig_idx on auprom_mt_demo.acct_voucher_signatures (garage_id, voucher_id);
-- ลายเซ็นไม่บังคับ (เจ้าของ 12 ธ.ค. 11:52): พิมพ์ชื่ออย่างเดียวได้ ไม่ต้องวาด → image_data = '' ได้ (ฐานที่ติดตั้งแล้ว: ผ่อน check เดิมให้กว้างขึ้น ไม่ลบข้อมูล)
alter table auprom_mt_demo.acct_signatures drop constraint if exists acct_signatures_image_data_check;
alter table auprom_mt_demo.acct_signatures add constraint acct_signatures_image_data_check
  check (image_data = '' or (image_data like 'data:image/png;base64,%' and length(image_data) <= 400000));
alter table auprom_mt_demo.acct_voucher_signatures drop constraint if exists acct_voucher_signatures_image_data_check;
alter table auprom_mt_demo.acct_voucher_signatures add constraint acct_voucher_signatures_image_data_check
  check (image_data = '' or (image_data like 'data:image/png;base64,%' and length(image_data) <= 400000));

-- กันแก้/ลบ: อนุญาตเฉพาะคอลัมน์ใน TG_ARGV[0] (คั่นด้วย ,) และเฉพาะแถวที่ยังไม่ปิด (TG_ARGV[1] ยังว่าง) ; ลบได้เมื่ออู่ถูกลบ (cascade) เท่านั้น
create or replace function auprom_mt_demo.acct_immutable() returns trigger
language plpgsql set search_path = pg_catalog as $$
declare allowed text[] := case when tg_nargs > 0 and tg_argv[0] <> '' then string_to_array(tg_argv[0], ',') else '{}'::text[] end;
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from auprom_mt_demo.garages where garage_id = old.garage_id) then
      raise exception 'ข้อมูลบัญชีที่บันทึกแล้วลบไม่ได้ (ใช้ยกเลิกแทน)' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_nargs > 1 and (to_jsonb(old) ->> tg_argv[1]) is not null then
    raise exception 'รายการนี้ถูกยกเลิกแล้ว แก้ไขไม่ได้' using errcode = '42501';
  end if;
  if (to_jsonb(new) - allowed) is distinct from (to_jsonb(old) - allowed) then
    raise exception 'ข้อมูลบัญชีที่บันทึกแล้วแก้ไขไม่ได้ (ยกเลิกแล้วออกใหม่ หรือออกใบลดหนี้/ใบเพิ่มหนี้)' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists acct_immutable on auprom_mt_demo.acct_documents;
create trigger acct_immutable before update or delete on auprom_mt_demo.acct_documents for each row
  execute function auprom_mt_demo.acct_immutable('status,cancelled_at,cancelled_by_email,cancel_reason', 'cancelled_at');
drop trigger if exists acct_immutable on auprom_mt_demo.acct_payments;
create trigger acct_immutable before update or delete on auprom_mt_demo.acct_payments for each row
  execute function auprom_mt_demo.acct_immutable('voided_at,voided_by_email,void_reason,doc_id,root_doc_id', 'voided_at');
drop trigger if exists acct_immutable on auprom_mt_demo.acct_purchases;
create trigger acct_immutable before update or delete on auprom_mt_demo.acct_purchases for each row
  execute function auprom_mt_demo.acct_immutable('voided_at,voided_by_email,void_reason', 'voided_at');
drop trigger if exists acct_immutable on auprom_mt_demo.acct_vouchers;
create trigger acct_immutable before update or delete on auprom_mt_demo.acct_vouchers for each row
  execute function auprom_mt_demo.acct_immutable('voided_at,voided_by_email,void_reason', 'voided_at');
drop trigger if exists acct_immutable on auprom_mt_demo.acct_voucher_signatures;
create trigger acct_immutable before update or delete on auprom_mt_demo.acct_voucher_signatures for each row
  execute function auprom_mt_demo.acct_immutable();
drop trigger if exists acct_immutable on auprom_mt_demo.acct_signatures;
create trigger acct_immutable before update or delete on auprom_mt_demo.acct_signatures for each row
  execute function auprom_mt_demo.acct_immutable('', '');

-- ───────── ตัวตนผู้เรียก และอู่ที่เลือกอยู่ (active garage) ─────────
-- ผู้ใช้: request.jwt.claims ->> 'sub' (Supabase Auth ตั้งให้ทุกคำขอ) จับคู่กับ app_users.auth_user_id
-- อู่ที่เลือก: app.garage_id (เซิร์ฟเวอร์ตั้งด้วย set_config(..., true) ในแต่ละ transaction)
--              หรือ header x-garage-id (เมื่อเรียกผ่าน PostgREST) — ปลอมได้แต่ไม่มีผล ถ้าไม่ได้เป็นสมาชิกอู่นั้น
-- ไม่มีอู่ที่เลือก = มองไม่เห็นข้อมูลอู่ใดเลย (fail-closed) ยกเว้นรายการอู่/สิทธิ์ของตัวเอง (ใช้ทำหน้าเลือกอู่)
create or replace function auprom_mt_demo.current_user_id() returns uuid
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare sub text; uid uuid;
begin
  sub := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub';
  if sub is null or sub = '' then return null; end if;
  select u.user_id into uid from auprom_mt_demo.app_users u where u.auth_user_id = sub::uuid and u.disabled_at is null;
  return uid;
exception when others then
  return null;
end $$;

create or replace function auprom_mt_demo.active_garage_id() returns uuid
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
create or replace function auprom_mt_demo.has_access(g uuid, b uuid, roles text[]) returns boolean
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select g is not null
     and g = auprom_mt_demo.active_garage_id()
     and exists (
       select 1
       from auprom_mt_demo.memberships m
       join auprom_mt_demo.garages ga on ga.garage_id = m.garage_id and ga.status = 'active'
       where m.garage_id = g
         and m.active
         and m.user_id = auprom_mt_demo.current_user_id()
         and (b is null or m.branch_id is null or m.branch_id = b)
         and m.role = any (roles))
$$;

-- อ่านใบงาน: บทบาทปกติเห็นทุกงานของสาขาที่มีสิทธิ์ ส่วนช่าง/ผู้รับเหมาเห็นเฉพาะงานที่มอบหมายให้ตัวเอง
create or replace function auprom_mt_demo.has_job_read(g uuid, b uuid, j uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select auprom_mt_demo.has_access(g, b, array['owner','manager','creator','accountant','advisor','qc_inspector','viewer'])
      or (auprom_mt_demo.has_access(g, b, array['mechanic','contractor'])
          and exists (
            select 1 from auprom_mt_demo.job_assignments a
            join auprom_mt_demo.staff s on s.garage_id = a.garage_id and s.staff_id = a.staff_id
            where a.garage_id = g and a.job_id = j and s.user_id = auprom_mt_demo.current_user_id() and s.active))
$$;

create or replace function auprom_mt_demo.is_member(g uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select exists (select 1 from auprom_mt_demo.memberships m
                 where m.garage_id = g and m.active and m.user_id = auprom_mt_demo.current_user_id())
$$;

create or replace function auprom_mt_demo.shares_garage(other uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select exists (select 1 from auprom_mt_demo.memberships me
                 join auprom_mt_demo.memberships them on them.garage_id = me.garage_id and them.user_id = other
                 where me.user_id = auprom_mt_demo.current_user_id() and me.active
                   and me.garage_id = auprom_mt_demo.active_garage_id())
$$;

-- เลขเอกสารถัดไปของสาขา (ล็อกแถวตัวนับ จึงไม่ซ้ำแม้กดพร้อมกัน) — สิทธิ์ตาม RLS ของผู้เรียก
create or replace function auprom_mt_demo.next_doc_no(g uuid, b uuid, p_doc_type text, p_prefix text, p_width integer default 3)
returns text language plpgsql set search_path = pg_catalog, auprom_mt_demo as $$
declare n integer;
begin
  insert into auprom_mt_demo.job_counters as c (garage_id, branch_id, doc_type, prefix, last_number)
  values (g, b, p_doc_type, p_prefix, 1)
  on conflict (garage_id, branch_id, doc_type, prefix) do update set last_number = c.last_number + 1
  returning last_number into n;
  if n is null then
    raise exception 'ไม่มีสิทธิ์ออกเลขเอกสารของสาขานี้' using errcode = '42501';
  end if;
  return p_prefix || lpad(n::text, greatest(p_width, length(n::text)), '0');
end $$;

-- ผู้เรียกเป็นผู้ดูแลแพลตฟอร์มหรือไม่ (ผู้ใช้ที่ถูกปิดบัญชีไม่นับ)
create or replace function auprom_mt_demo.is_platform_admin() returns boolean
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select exists (select 1 from auprom_mt_demo.platform_admins p where p.user_id = auprom_mt_demo.current_user_id())
$$;

-- สร้างอู่ใหม่ พร้อมสาขาหลัก สิทธิ์ owner และค่าเริ่มต้น — เฉพาะผู้ดูแลแพลตฟอร์ม
-- p_owner_email ว่าง = ผู้เรียกเป็นเจ้าของอู่เอง; ระบุอีเมล = ผู้ดูแลสร้างอู่ให้คนอื่น (ผู้ดูแลไม่ได้สิทธิ์ในอู่นั้น)
drop function if exists auprom_mt_demo.create_garage(text, text, text, text);
create or replace function auprom_mt_demo.create_garage(p_slug text, p_name text, p_branch_code text default 'HQ', p_branch_name text default 'สำนักงานใหญ่', p_owner_email text default null)
returns uuid language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare uid uuid := auprom_mt_demo.current_user_id(); g uuid; owner_uid uuid;
begin
  if uid is null then raise exception 'ต้องล็อกอินก่อนสร้างอู่' using errcode = '42501'; end if;
  if not auprom_mt_demo.is_platform_admin() then
    raise exception 'เฉพาะผู้ดูแลแพลตฟอร์มเท่านั้นที่สร้างอู่ใหม่ได้' using errcode = '42501';
  end if;
  if coalesce(btrim(p_owner_email), '') <> '' then
    insert into auprom_mt_demo.app_users (email) values (lower(btrim(p_owner_email)))
    on conflict (email) do update set email = excluded.email returning user_id into owner_uid;
  else
    owner_uid := uid;
  end if;
  insert into auprom_mt_demo.garages (slug, name, owner_user_id) values (p_slug, p_name, owner_uid) returning garage_id into g;
  insert into auprom_mt_demo.branches (garage_id, code, name, is_main) values (g, p_branch_code, p_branch_name, true);
  insert into auprom_mt_demo.memberships (garage_id, user_id, role) values (g, owner_uid, 'owner');
  insert into auprom_mt_demo.garage_settings (garage_id) values (g);
  insert into auprom_mt_demo.notification_settings (garage_id) values (g);
  return g;
end $$;

-- รายชื่ออู่ทั้งแพลตฟอร์ม (ชื่อ/สถานะ/เจ้าของ เท่านั้น — ไม่มีข้อมูลธุรกิจของอู่) สำหรับผู้ดูแล
create or replace function auprom_mt_demo.platform_list_garages()
returns table (garage_id uuid, slug text, name text, status text, owner_email text, created_at timestamptz)
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
begin
  if not auprom_mt_demo.is_platform_admin() then
    raise exception 'เฉพาะผู้ดูแลแพลตฟอร์ม' using errcode = '42501';
  end if;
  return query select ga.garage_id, ga.slug, ga.name, ga.status, u.email, ga.created_at
               from auprom_mt_demo.garages ga left join auprom_mt_demo.app_users u on u.user_id = ga.owner_user_id order by ga.created_at;
end $$;

-- ระงับ/เปิด/ปิดอู่ (ไม่ลบข้อมูล)
create or replace function auprom_mt_demo.platform_set_garage_status(p_garage uuid, p_status text) returns void
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare prev text;
begin
  if not auprom_mt_demo.is_platform_admin() then
    raise exception 'เฉพาะผู้ดูแลแพลตฟอร์ม' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active', 'suspended', 'closed') then raise exception 'สถานะไม่ถูกต้อง'; end if;
  select status into prev from auprom_mt_demo.garages where garage_id = p_garage for update;
  if not found then raise exception 'ไม่พบอู่ %', p_garage; end if;
  update auprom_mt_demo.garages set status = p_status where garage_id = p_garage;
  if prev is distinct from p_status then
    perform auprom_mt_demo._platform_log('garage.status', p_garage, jsonb_build_object('before', prev, 'after', p_status));
  end if;
end $$;

-- ใช้ฝั่งเซิร์ฟเวอร์เท่านั้น (service_role)
create or replace function auprom_mt_demo.grant_platform_admin(p_email text, p_note text default '') returns uuid
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare uid uuid;
begin
  insert into auprom_mt_demo.app_users (email) values (lower(btrim(p_email)))
  on conflict (email) do update set email = excluded.email returning user_id into uid;
  insert into auprom_mt_demo.platform_admins (user_id, note) values (uid, coalesce(p_note, ''))
  on conflict (user_id) do update set note = excluded.note;
  return uid;
end $$;

create or replace function auprom_mt_demo.revoke_platform_admin(p_email text) returns void
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare uid uuid;
begin
  select user_id into uid from auprom_mt_demo.app_users where email = lower(btrim(p_email));
  if uid is null or not exists (select 1 from auprom_mt_demo.platform_admins where user_id = uid) then return; end if;
  if (select count(*) from auprom_mt_demo.platform_admins) <= 1 then
    raise exception 'ต้องมีผู้ดูแลแพลตฟอร์มอย่างน้อยหนึ่งคน' using errcode = '23514';
  end if;
  delete from auprom_mt_demo.platform_admins where user_id = uid;
end $$;

-- ใช้ฝั่งเซิร์ฟเวอร์เท่านั้น (service_role): ผูกบัญชี Supabase Auth กับ app_users ตามอีเมล
create or replace function auprom_mt_demo.ensure_app_user(p_auth_user_id uuid, p_email text, p_display_name text default '')
returns uuid language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare uid uuid; e text := lower(btrim(p_email));
begin
  insert into auprom_mt_demo.app_users (auth_user_id, email, display_name) values (p_auth_user_id, e, coalesce(p_display_name, ''))
  on conflict (email) do update set auth_user_id = coalesce(auprom_mt_demo.app_users.auth_user_id, excluded.auth_user_id)
  returning user_id, auth_user_id into uid, p_auth_user_id;
  return uid;
end $$;

-- ───────── trigger: เจ้าของคนสุดท้าย, audit ─────────
create or replace function auprom_mt_demo.keep_last_owner() returns trigger
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
begin
  if not exists (select 1 from auprom_mt_demo.garages where garage_id = old.garage_id) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if old.role = 'owner' and old.active
     and (tg_op = 'DELETE' or new.role <> 'owner' or not new.active)
     and not exists (select 1 from auprom_mt_demo.memberships m
                     where m.garage_id = old.garage_id and m.role = 'owner' and m.active and m.membership_id <> old.membership_id) then
    raise exception 'อู่ต้องมีเจ้าของอย่างน้อยหนึ่งคน' using errcode = '23514';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create or replace function auprom_mt_demo.audit_row() returns trigger
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare
  rec jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  prev jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  g uuid := (rec ->> 'garage_id')::uuid;
  keys jsonb;
  diff jsonb;
begin
  if coalesce(current_setting('auprom_mt_demo.importing', true), '') = 'on' then return null; end if;
  if not exists (select 1 from auprom_mt_demo.garages where garage_id = g) then return null; end if;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into keys from jsonb_each(rec) where key like '%\_id' escape '\';
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(n.key, n.value) into diff
    from jsonb_each(rec) n
    where n.key not in ('updated_at', 'version') and n.value is distinct from prev -> n.key;
    if diff is null then return null; end if;
  elsif tg_op = 'DELETE' then
    diff := rec;
  end if;
  insert into auprom_mt_demo.audit_log (garage_id, table_name, action, row_key, changed, actor_user_id)
  values (g, tg_table_name, lower(tg_op), keys, diff, auprom_mt_demo.current_user_id());
  return null;
end $$;

do $trg$
declare t text;
begin
  -- touch_row: ทุกตารางที่มี version
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           join pg_attribute a on a.attrelid = c.oid and a.attname = 'version' and not a.attisdropped
           where n.nspname = 'auprom_mt_demo' and c.relkind = 'r' loop
    execute format('drop trigger if exists touch_row on auprom_mt_demo.%I', t);
    execute format('create trigger touch_row before update on auprom_mt_demo.%I for each row execute function auprom_mt_demo.touch_row()', t);
  end loop;
  -- forbid_garage_change: ทุกตารางที่มี garage_id
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           join pg_attribute a on a.attrelid = c.oid and a.attname = 'garage_id' and not a.attisdropped
           where n.nspname = 'auprom_mt_demo' and c.relkind = 'r' and c.relname <> 'garages' loop
    execute format('drop trigger if exists forbid_garage_change on auprom_mt_demo.%I', t);
    execute format('create trigger forbid_garage_change before update of garage_id on auprom_mt_demo.%I for each row execute function auprom_mt_demo.forbid_garage_change()', t);
  end loop;
  foreach t in array array['memberships','staff','branches','jobs','claims','claim_lines','payments','cash_closings','stock_items','stock_moves','garage_settings','job_print_docs','customers'] loop
    execute format('drop trigger if exists audit_row on auprom_mt_demo.%I', t);
    execute format('create trigger audit_row after insert or update or delete on auprom_mt_demo.%I for each row execute function auprom_mt_demo.audit_row()', t);
  end loop;
end
$trg$;
drop trigger if exists forbid_garage_change on auprom_mt_demo.garages;
create trigger forbid_garage_change before update of garage_id on auprom_mt_demo.garages for each row execute function auprom_mt_demo.forbid_garage_change();
drop trigger if exists keep_last_owner on auprom_mt_demo.memberships;
create trigger keep_last_owner before update or delete on auprom_mt_demo.memberships for each row execute function auprom_mt_demo.keep_last_owner();

-- ───────── RLS ─────────
-- กลุ่มบทบาท
--   READ   ทุกบทบาท (viewer อ่านได้อย่างเดียว)
--   WRITE  owner manager creator accountant advisor
--   QC     WRITE + qc_inspector          (รายการ QC)
--   MONEY  owner manager creator accountant   (เงินสด/ปิดยอด)  อ่านเพิ่ม advisor
--   ADMIN  owner manager creator         (ตั้งค่า สาขา พนักงาน รายการอ้างอิง audit)
--   STOCK  เขียน: owner manager advisor(เสมียน)   อ่าน: + viewer   ช่าง/ผู้รับเหมา/บัญชี/ตรวจ QC/creator ห้ามแตะสต็อกทั้งอ่านและเขียน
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
  r_stock_w text := quote_literal('{owner,manager,advisor}') || '::text[]';
  r_stock_r text := quote_literal('{owner,manager,advisor,viewer,creator,accountant,qc_inspector}') || '::text[]';
  r_owner text := quote_literal('{owner}') || '::text[]';
  spec text[][];
  i int;
  t text; rd text; wr text;
  p record;
begin
  spec := array[
    -- table, read expr, write expr
    ['branches',          format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_read),  format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_admin)],
    ['staff',             format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_read),  format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_admin)],
    ['garage_settings',   format('auprom_mt_demo.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_demo.has_access(garage_id, null, %s)', r_admin)],
    ['insurers',          format('auprom_mt_demo.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_demo.has_access(garage_id, null, %s)', r_admin)],
    ['car_brands',        format('auprom_mt_demo.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_demo.has_access(garage_id, null, %s)', r_admin)],
    ['part_catalog',      format('auprom_mt_demo.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_demo.has_access(garage_id, null, %s)', r_admin)],
    ['customers',         format('auprom_mt_demo.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_demo.has_access(garage_id, null, %s)', r_write)],
    ['vehicles',          format('auprom_mt_demo.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_demo.has_access(garage_id, null, %s)', r_write)],
    ['blacklist_entries', format('auprom_mt_demo.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_demo.has_access(garage_id, null, %s)', r_write)],
    ['media',             format('auprom_mt_demo.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_demo.has_access(garage_id, null, %s)', r_write)],
    ['job_counters',      format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write), format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['jobs',              'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_assignments',   'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_work_lines',    'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['claims',            'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['claim_lines',       'exists (select 1 from auprom_mt_demo.claims c where c.garage_id = claim_lines.garage_id and c.claim_id = claim_lines.claim_id)',
                                                                                              format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_damages',       'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_labor_lines',   'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_part_lines',    'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_qc_items',      'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_qc)],
    ['job_installments',  'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_money_notes',   'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_photos',        'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_documents',     'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['job_print_docs',    'auprom_mt_demo.has_job_read(garage_id, branch_id, job_id)',            format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_write)],
    ['payments',          format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_mread), format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_money)],
    ['cash_closings',     format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_mread), format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_money)],
    ['stock_items',       format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_stock_r), format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_stock_w)],
    ['stock_moves',       format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_stock_r), format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_stock_w)],
    ['job_history',       format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_view), format('auprom_mt_demo.has_access(garage_id, branch_id, %s)', r_qc)],
    ['device_seats',      format('auprom_mt_demo.has_access(garage_id, null, %s)', r_read),       format('auprom_mt_demo.has_access(garage_id, null, %s)', r_staff)],
    ['audit_log',         format('auprom_mt_demo.has_access(garage_id, null, %s)', r_admin),      'false'],
    ['import_batches',    format('auprom_mt_demo.has_access(garage_id, null, %s)', r_admin),      'false'],
    ['garages',           'auprom_mt_demo.is_member(garage_id)',                                   format('auprom_mt_demo.has_access(garage_id, null, %s)', r_owner)],
    ['memberships',       format('user_id = auprom_mt_demo.current_user_id() or auprom_mt_demo.has_access(garage_id, null, %s)', r_admin),
                                                                                              format('auprom_mt_demo.has_access(garage_id, null, %s)', r_owner)],
    ['notification_settings', format('(user_id is null and auprom_mt_demo.has_access(garage_id, null, %s)) or (user_id = auprom_mt_demo.current_user_id() and auprom_mt_demo.has_access(garage_id, null, %s))', r_read, r_read),
                                                                                              format('(user_id is null and auprom_mt_demo.has_access(garage_id, null, %s)) or (user_id = auprom_mt_demo.current_user_id() and auprom_mt_demo.has_access(garage_id, null, %s))', r_admin, r_staff)],
    -- บัญชี: อ่าน = กลุ่มเงิน (r_mread) ; เขียนตรงไม่ได้ ต้องผ่าน app_acct_* (ตรวจบทบาท + กันแก้เอกสารที่ออกแล้ว)
    ['acct_settings',     format('auprom_mt_demo.has_access(garage_id, null, %s)', r_mread),      'false'],
    ['acct_parties',      format('auprom_mt_demo.has_access(garage_id, null, %s)', r_mread),      'false'],
    ['acct_counters',     format('auprom_mt_demo.has_access(garage_id, null, %s)', r_mread),      'false'],
    ['acct_documents',    format('auprom_mt_demo.has_access(garage_id, null, %s)', r_mread),      'false'],
    ['acct_payments',     format('auprom_mt_demo.has_access(garage_id, null, %s)', r_mread),      'false'],
    ['acct_purchases',    format('auprom_mt_demo.has_access(garage_id, null, %s)', r_mread),      'false'],
    ['acct_signatures',   format('auprom_mt_demo.has_access(garage_id, null, %s)', r_mread),      'false'],
    ['acct_vouchers',     format('auprom_mt_demo.has_access(garage_id, null, %s)', r_mread),      'false'],
    ['acct_voucher_signatures', format('auprom_mt_demo.has_access(garage_id, null, %s)', r_mread), 'false'],
    ['acct_deposit_tax',  format('auprom_mt_demo.has_access(garage_id, null, %s)', r_mread),      'false'],
    ['platform_admins',   'auprom_mt_demo.is_platform_admin()',                                   'false'],
    ['platform_audit',    'auprom_mt_demo.is_platform_admin()',                                   'false'],
    ['platform_snapshots', 'auprom_mt_demo.is_platform_admin()',                                  'false'],
    ['app_users',         'user_id = auprom_mt_demo.current_user_id() or auprom_mt_demo.shares_garage(user_id)', 'user_id = auprom_mt_demo.current_user_id()']
  ];
  for i in 1 .. array_length(spec, 1) loop
    t := spec[i][1]; rd := spec[i][2]; wr := spec[i][3];
    execute format('alter table auprom_mt_demo.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'auprom_mt_demo' and tablename = t loop
      execute format('drop policy %I on auprom_mt_demo.%I', p.policyname, t);
    end loop;
    execute format('create policy mt_select on auprom_mt_demo.%I for select to auprom_demo_rls using (%s)', t, rd);
    execute format('create policy mt_insert on auprom_mt_demo.%I for insert to auprom_demo_rls with check (%s)', t, wr);
    execute format('create policy mt_update on auprom_mt_demo.%I for update to auprom_demo_rls using (%s) with check (%s)', t, wr, wr);
    execute format('create policy mt_delete on auprom_mt_demo.%I for delete to auprom_demo_rls using (%s)', t, wr);
  end loop;
  -- อู่: สร้างผ่าน create_garage() เท่านั้น และลบผ่าน API ไม่ได้ (ปิดอู่ด้วย status)
  execute 'drop policy mt_insert on auprom_mt_demo.garages';
  execute 'drop policy mt_delete on auprom_mt_demo.garages';
  execute 'create policy mt_insert on auprom_mt_demo.garages for insert to auprom_demo_rls with check (false)';
  execute 'create policy mt_delete on auprom_mt_demo.garages for delete to auprom_demo_rls using (false)';
  -- ตรวจว่าไม่มีตารางใดหลุดจาก RLS
  for p in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'auprom_mt_demo' and c.relkind = 'r' and not c.relrowsecurity loop
    raise exception 'ตาราง % ยังไม่เปิด RLS', p.relname;
  end loop;
end
$rls$;

-- ───────── ย้ายข้อมูลจาก garage.json (หนึ่งไฟล์ = หนึ่งอู่ + สาขาหลัก) ─────────
create or replace function auprom_mt_demo._t(j jsonb, k text) returns text
language sql immutable set search_path = pg_catalog as $$
  select coalesce(case jsonb_typeof(j -> k) when 'string' then j ->> k when 'number' then j ->> k when 'boolean' then j ->> k end, '')
$$;

create or replace function auprom_mt_demo._n(j jsonb, k text) returns numeric
language sql immutable set search_path = pg_catalog as $$
  select coalesce(case jsonb_typeof(j -> k)
                    when 'number' then (j ->> k)::numeric
                    when 'string' then case when btrim(j ->> k) ~ '^-?[0-9]+(\.[0-9]+)?$' then btrim(j ->> k)::numeric end
                  end, 0)
$$;

create or replace function auprom_mt_demo._ts(v text) returns timestamptz
language plpgsql stable set search_path = pg_catalog as $$
begin
  if v is null or btrim(v) = '' then return null; end if;
  return v::timestamptz;
exception when others then
  return null;
end $$;

create or replace function auprom_mt_demo._a(j jsonb) returns jsonb
language sql immutable set search_path = pg_catalog as $$
  select case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end
$$;

create or replace function auprom_mt_demo._strs(j jsonb) returns text[]
language sql immutable set search_path = pg_catalog as $$
  select coalesce(array_agg(btrim(e #>> '{}') order by o), '{}')
  from jsonb_array_elements(case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end) with ordinality as x(e, o)
  where jsonb_typeof(e) in ('string', 'number') and btrim(e #>> '{}') <> ''
$$;

create or replace function auprom_mt_demo._staff(g uuid, p_name text, p_role text) returns uuid
language plpgsql set search_path = pg_catalog, auprom_mt_demo as $$
declare sid uuid; nm text := btrim(coalesce(p_name, ''));
begin
  if nm = '' then return null; end if;
  select staff_id into sid from auprom_mt_demo.staff where garage_id = g and lower(btrim(display_name)) = lower(nm);
  if sid is null then
    insert into auprom_mt_demo.staff (garage_id, display_name, roles)
    values (g, nm, case when p_role is null then '{}'::text[] else array[p_role] end) returning staff_id into sid;
  elsif p_role is not null then
    update auprom_mt_demo.staff set roles = array(select distinct unnest(roles || array[p_role]) order by 1)
    where garage_id = g and staff_id = sid and not (p_role = any (roles));
  end if;
  return sid;
end $$;

-- เนื้อหาการ import (ใช้ร่วมกันระหว่าง import_garage_json กับ app_save_garage) — เขียนลงอู่ g สาขา b ที่มีอยู่แล้ว
-- คืนจำนวนรายการที่ข้าม ; p_stock = false → ไม่ import สต็อก
create or replace function auprom_mt_demo._import_into(g uuid, b uuid, p_doc jsonb, p_side jsonb, p_stock boolean)
returns integer language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
#variable_conflict use_column
declare
  shop jsonb := coalesce(p_doc -> 'shop', '{}'::jsonb);
  j jsonb; c jsonb; x jsonb; o bigint; o2 bigint;
  jid uuid; cid uuid; vid uuid; clid uuid; did uuid; sid uuid; iid uuid;
  claim_map jsonb; damage_map jsonb;
  job_map jsonb := '{}'::jsonb; item_map jsonb := '{}'::jsonb;
  st text; jt text; jno text; dup boolean; pk text; nm text;
  role_list record;
  dk text; dv jsonb; dno text;
  skipped integer := 0;
  jobs_only boolean := coalesce(p_side ->> 'jobsOnly', '') = 'true';
begin
  if coalesce(current_setting('auprom_mt_demo.importing', true), '') <> 'on' then
    raise exception '_import_into: ต้องเรียกผ่าน import_garage_json, app_save_garage หรือ app_save_job เท่านั้น';
  end if;
  -- jobsOnly (app_save_job): ข้ามตั้งค่า / พนักงาน / ลูกค้า / บัญชีดำ / สต็อก — เขียนเฉพาะใบงานที่ส่งมา
  if not jobs_only then
  -- ตั้งค่า / แจ้งเตือน / รายการอ้างอิง
  insert into auprom_mt_demo.garage_settings (garage_id, doc_settings, repair_qc, pre_qc)
  values (g, case when jsonb_typeof(shop -> 'docs') = 'object' then (shop -> 'docs') - 'branch' else '{}'::jsonb end,
          auprom_mt_demo._strs(shop -> 'repairQc'), auprom_mt_demo._strs(shop -> 'preQc'))
  on conflict (garage_id) do update set doc_settings = excluded.doc_settings, repair_qc = excluded.repair_qc, pre_qc = excluded.pre_qc, updated_at = now();
  insert into auprom_mt_demo.notification_settings (garage_id, alert_lead_days, browser_notify, show_qc_bell, dismissed_alerts)
  values (g, least(30, greatest(0, coalesce(nullif(auprom_mt_demo._n(shop, 'alertLeadDays'), 0), 1)))::int,
          coalesce(shop ->> 'browserNotify', 'false') = 'true', coalesce(shop ->> 'showQcBell', 'true') <> 'false',
          auprom_mt_demo._strs(shop -> 'dismissedAlerts'));
  insert into auprom_mt_demo.insurers (garage_id, name, position)
    select g, n, o from unnest(auprom_mt_demo._strs(shop -> 'insurers')) with ordinality u(n, o) on conflict do nothing;
  insert into auprom_mt_demo.car_brands (garage_id, name, position)
    select g, n, o from unnest(auprom_mt_demo._strs(shop -> 'brands')) with ordinality u(n, o) on conflict do nothing;
  insert into auprom_mt_demo.part_catalog (garage_id, name, position)
    select g, n, o from unnest(auprom_mt_demo._strs(shop -> 'parts')) with ordinality u(n, o) on conflict do nothing;

  -- พนักงาน (list ชื่อ → staff + บทบาท)
  for role_list in select * from (values ('owners','owner'),('managers','manager'),('creators','creator'),('accountants','accountant'),
                                         ('advisors','advisor'),('qcInspectors','qc_inspector'),('mechanics','mechanic'),('contractors','contractor')) v(k, r) loop
    foreach nm in array auprom_mt_demo._strs(shop -> role_list.k) loop
      perform auprom_mt_demo._staff(g, nm, role_list.r);
    end loop;
  end loop;

  -- ลูกค้า / บัญชีดำ
  for c in select e from jsonb_array_elements(auprom_mt_demo._a(p_doc -> 'customers')) e where jsonb_typeof(e) = 'object' loop
    insert into auprom_mt_demo.customers (garage_id, legacy_id, name, phone, line_id, email, address, tax_id, notes, created_at)
    values (g, nullif(auprom_mt_demo._t(c, 'id'), ''), auprom_mt_demo._t(c, 'name'), auprom_mt_demo._t(c, 'phone'), auprom_mt_demo._t(c, 'lineId'),
            auprom_mt_demo._t(c, 'email'), auprom_mt_demo._t(c, 'address'), auprom_mt_demo._t(c, 'taxId'), auprom_mt_demo._t(c, 'notes'),
            coalesce(auprom_mt_demo._ts(c ->> 'createdAt'), now()))
    on conflict do nothing;
  end loop;
  insert into auprom_mt_demo.blacklist_entries (garage_id, legacy_id, name, phone, plate, notes, created_at)
    select g, nullif(auprom_mt_demo._t(e, 'id'), ''), auprom_mt_demo._t(e, 'name'), auprom_mt_demo._t(e, 'phone'), auprom_mt_demo._t(e, 'plate'),
           auprom_mt_demo._t(e, 'notes'), coalesce(auprom_mt_demo._ts(e ->> 'createdAt'), now())
    from jsonb_array_elements(auprom_mt_demo._a(p_doc -> 'blacklist')) e where jsonb_typeof(e) = 'object';

  -- สต็อก (เข้าสาขาหลัก) — p_stock = false: ไม่แตะสต็อกเลย (ผู้บันทึกไม่มีสิทธิ์เขียนสต็อก)
  for c, o in select e, ord from jsonb_array_elements(auprom_mt_demo._a(case when p_stock then shop -> 'stockItems' end)) with ordinality x(e, ord) where jsonb_typeof(e) = 'object' loop
    if btrim(auprom_mt_demo._t(c, 'name')) = '' then skipped := skipped + 1; continue; end if;
    insert into auprom_mt_demo.stock_items (garage_id, branch_id, legacy_id, name, sku, unit, qty, min_qty, cost, location, position)
    values (g, b, nullif(auprom_mt_demo._t(c, 'id'), ''), auprom_mt_demo._t(c, 'name'),
            case when exists (select 1 from auprom_mt_demo.stock_items s where s.garage_id = g and s.branch_id = b and lower(s.sku) = lower(auprom_mt_demo._t(c, 'sku')))
                 then '' else auprom_mt_demo._t(c, 'sku') end,
            auprom_mt_demo._t(c, 'unit'), auprom_mt_demo._n(c, 'qty'), auprom_mt_demo._n(c, 'minQty'), auprom_mt_demo._n(c, 'cost'), auprom_mt_demo._t(c, 'location'), o)
    on conflict do nothing
    returning item_id into iid;
    if iid is not null and auprom_mt_demo._t(c, 'id') <> '' then item_map := item_map || jsonb_build_object(auprom_mt_demo._t(c, 'id'), iid); end if;
    iid := null;
  end loop;
  end if; -- not jobs_only

  -- ใบงาน
  for j in select e from jsonb_array_elements(auprom_mt_demo._a(p_doc -> 'jobs')) e where jsonb_typeof(e) = 'object' loop
    cid := null; vid := null;
    select customer_id into cid from auprom_mt_demo.customers where garage_id = g and legacy_id = nullif(auprom_mt_demo._t(j, 'customerId'), '');
    pk := upper(regexp_replace(auprom_mt_demo._t(j, 'plate'), '[\s\-\.]', '', 'g'));
    if pk <> '' then
      select vehicle_id into vid from auprom_mt_demo.vehicles where garage_id = g and plate_key = pk;
      if vid is null then
        insert into auprom_mt_demo.vehicles (garage_id, customer_id, plate, province, brand, model, variant, year, color, vin, engine_no)
        values (g, cid, auprom_mt_demo._t(j, 'plate'), auprom_mt_demo._t(j -> 'intake', 'plateProvince'), auprom_mt_demo._t(j, 'brand'), auprom_mt_demo._t(j, 'model'),
                auprom_mt_demo._t(j, 'variant'), auprom_mt_demo._t(j, 'year'), auprom_mt_demo._t(j, 'color'), auprom_mt_demo._t(j, 'vin'),
                auprom_mt_demo._t(j -> 'intake', 'engineNo'))
        returning vehicle_id into vid;
      end if;
    end if;
    st := auprom_mt_demo._t(j, 'status');
    if st not in ('queued','received','inspecting','waiting_parts','repairing','qc','ready','delivered','recovered','cancelled') then st := 'received'; end if;
    jt := case when auprom_mt_demo._t(j, 'jobType') = 'insurance' then 'insurance' else 'cash' end;
    jno := btrim(auprom_mt_demo._t(j, 'jobNumber'));
    dup := jno <> '' and exists (select 1 from auprom_mt_demo.jobs where garage_id = g and branch_id = b and job_no = jno and not duplicate_flag);
    if auprom_mt_demo._t(j, 'id') <> '' and job_map ? auprom_mt_demo._t(j, 'id') then skipped := skipped + 1; continue; end if;

    insert into auprom_mt_demo.jobs (garage_id, branch_id, legacy_id, job_no, duplicate_flag, customer_id, vehicle_id, plate, job_type, status,
      mileage, insurance_company, claim_number, received_at, appointment_at, promised_at, delivered_at, advisor_name, mechanic_name, notes,
      qc_status, qc_by, qc_at, qc_notes, qc_entered_at, cost_parts, cost_labor, cost_other, cost_other_note, quoted_price, discount,
      paid_amount, approved_amount, paid_at, approved_at, money_pay_status, money_note, intake, created_by, updated_by, extra, created_at, updated_at)
    values (g, b, nullif(auprom_mt_demo._t(j, 'id'), ''), jno, dup, cid, vid, auprom_mt_demo._t(j, 'plate'), jt, st,
      auprom_mt_demo._t(j, 'mileage'), auprom_mt_demo._t(j, 'insuranceCompany'), auprom_mt_demo._t(j, 'claimNumber'), auprom_mt_demo._ts(j ->> 'receivedAt'),
      auprom_mt_demo._t(j, 'appointmentAt'), auprom_mt_demo._t(j, 'promisedAt'), auprom_mt_demo._t(j, 'deliveredAt'), auprom_mt_demo._t(j, 'advisor'),
      auprom_mt_demo._t(j, 'mechanic'), auprom_mt_demo._t(j, 'notes'),
      case when auprom_mt_demo._t(j, 'qcStatus') in ('pending','checking','passed','rework') then auprom_mt_demo._t(j, 'qcStatus') else 'pending' end,
      auprom_mt_demo._t(j, 'qcBy'), auprom_mt_demo._t(j, 'qcAt'), auprom_mt_demo._t(j, 'qcNotes'), auprom_mt_demo._t(j, 'qcEnteredAt'),
      auprom_mt_demo._n(j, 'costParts'), auprom_mt_demo._n(j, 'costLabor'), auprom_mt_demo._n(j, 'costOther'), auprom_mt_demo._t(j, 'costOtherNote'),
      auprom_mt_demo._n(j, 'quotedPrice'), auprom_mt_demo._n(j, 'discount'), auprom_mt_demo._n(j, 'paidAmount'), auprom_mt_demo._n(j, 'approvedAmount'),
      auprom_mt_demo._t(j, 'paidAt'), auprom_mt_demo._t(j, 'approvedAt'),
      case when auprom_mt_demo._t(j, 'moneyPayStatus') in ('due','paid','partial') then auprom_mt_demo._t(j, 'moneyPayStatus') else '' end,
      auprom_mt_demo._t(j, 'moneyNote'),
      case when jsonb_typeof(j -> 'intake') = 'object' then j -> 'intake' else '{}'::jsonb end,
      case when jsonb_typeof(j -> 'createdBy') = 'object' then j -> 'createdBy' end,
      case when jsonb_typeof(j -> 'updatedBy') = 'object' then j -> 'updatedBy' end,
      j - array['id','jobNumber','plate','brand','model','year','color','mileage','customerId','jobType','insuranceCompany','claimNumber','status',
                'receivedAt','appointmentAt','promisedAt','deliveredAt','advisor','mechanic','notes','workLines','damages','album','afterAlbum',
                'partsAlbum','claims','docs','qcStatus','qcBy','qcAt','qcNotes','qcItems','preQcItems','qcEnteredAt','laborLines','partLines',
                'cashLines','costParts','costLabor','costOther','costOtherNote','quotedPrice','discount','paidAmount','approvedAmount','paidAt',
                'approvedAt','installments','charges','moneyPayStatus','moneyNote','createdAt','updatedAt','createdBy','updatedBy','vin','variant',
                'intake','invoiceDoc','invoiceDocs','invoiceSkip','extraInvoices','quoteHidden','extraQuotes','quotes','quote'],
      coalesce(auprom_mt_demo._ts(j ->> 'createdAt'), now()), coalesce(auprom_mt_demo._ts(j ->> 'updatedAt'), now()))
    returning job_id into jid;
    if auprom_mt_demo._t(j, 'id') <> '' then job_map := job_map || jsonb_build_object(auprom_mt_demo._t(j, 'id'), jid); end if;

    -- ผู้รับผิดชอบ
    sid := auprom_mt_demo._staff(g, auprom_mt_demo._t(j, 'advisor'), null);
    if sid is not null then insert into auprom_mt_demo.job_assignments (garage_id, branch_id, job_id, staff_id, duty) values (g, b, jid, sid, 'advisor') on conflict do nothing; end if;
    sid := auprom_mt_demo._staff(g, auprom_mt_demo._t(j, 'mechanic'), null);
    if sid is not null then insert into auprom_mt_demo.job_assignments (garage_id, branch_id, job_id, staff_id, duty) values (g, b, jid, sid, 'mechanic') on conflict do nothing; end if;
    sid := auprom_mt_demo._staff(g, auprom_mt_demo._t(j, 'qcBy'), null);
    if sid is not null then insert into auprom_mt_demo.job_assignments (garage_id, branch_id, job_id, staff_id, duty) values (g, b, jid, sid, 'qc') on conflict do nothing; end if;

    insert into auprom_mt_demo.job_work_lines (garage_id, branch_id, job_id, legacy_id, position, text)
      select g, b, jid, nullif(auprom_mt_demo._t(e, 'id'), ''), o, auprom_mt_demo._t(e, 'text')
      from jsonb_array_elements(auprom_mt_demo._a(j -> 'workLines')) with ordinality x(e, o) where jsonb_typeof(e) = 'object';

    -- เคลม
    claim_map := '{}'::jsonb;
    for c, o in select e, ord from jsonb_array_elements(auprom_mt_demo._a(j -> 'claims')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object' loop
      insert into auprom_mt_demo.claims (garage_id, branch_id, job_id, legacy_id, title, claim_no, insurance_company, source, payment_status, damage_level,
        cost_parts, cost_labor, cost_other, cost_other_note, quoted_price, discount, paid_amount, payment_due_at, paid_at, approved_at, notes,
        parts, emcs, comments, position)
      values (g, b, jid, nullif(auprom_mt_demo._t(c, 'id'), ''), auprom_mt_demo._t(c, 'title'), auprom_mt_demo._t(c, 'claimNumber'), auprom_mt_demo._t(c, 'insuranceCompany'),
        case when auprom_mt_demo._t(c, 'source') = 'emcs' then 'emcs' else '' end,
        case when auprom_mt_demo._t(c, 'paymentStatus') in ('priced','claimed','paid') then auprom_mt_demo._t(c, 'paymentStatus') else 'priced' end,
        case when auprom_mt_demo._t(c, 'damageLevel') in ('A','B','C','D') then auprom_mt_demo._t(c, 'damageLevel') else '' end,
        auprom_mt_demo._n(c, 'costParts'), auprom_mt_demo._n(c, 'costLabor'), auprom_mt_demo._n(c, 'costOther'), auprom_mt_demo._t(c, 'costOtherNote'),
        auprom_mt_demo._n(c, 'quotedPrice'), auprom_mt_demo._n(c, 'discount'), auprom_mt_demo._n(c, 'paidAmount'),
        auprom_mt_demo._t(c, 'paymentDueAt'), auprom_mt_demo._t(c, 'paidAt'), auprom_mt_demo._t(c, 'approvedAt'), auprom_mt_demo._t(c, 'notes'),
        auprom_mt_demo._a(c -> 'damages'),
        c - array['id','title','claimNumber','insuranceCompany','source','paymentStatus','damageLevel','costParts','costLabor','costOther',
                  'costOtherNote','quotedPrice','discount','paidAmount','paymentDueAt','paidAt','approvedAt','notes','damages','extras',
                  'oldDamages','charges','album','lines','comments'],
        auprom_mt_demo._a(c -> 'comments'), o)
      returning claim_id into clid;
      if auprom_mt_demo._t(c, 'id') <> '' then claim_map := claim_map || jsonb_build_object(auprom_mt_demo._t(c, 'id'), clid); end if;
      insert into auprom_mt_demo.claim_lines (garage_id, branch_id, claim_id, legacy_id, kind, line_no, part_no, item, qty, full_price, quoted_grade,
        quoted, approved_grade, approved, discount_pct, supplier, round, status, position)
        select g, b, clid, nullif(auprom_mt_demo._t(e, 'id'), ''),
               case when auprom_mt_demo._t(e, 'kind') in ('labor','part','other') then auprom_mt_demo._t(e, 'kind') else 'other' end,
               coalesce(nullif(auprom_mt_demo._n(e, 'no'), 0), ord)::int, auprom_mt_demo._t(e, 'partNo'), auprom_mt_demo._t(e, 'item'), auprom_mt_demo._n(e, 'qty'),
               auprom_mt_demo._n(e, 'fullPrice'), auprom_mt_demo._t(e, 'quotedGrade'), auprom_mt_demo._n(e, 'quoted'), auprom_mt_demo._t(e, 'approvedGrade'),
               auprom_mt_demo._n(e, 'approved'), least(100, greatest(0, auprom_mt_demo._n(e, 'discountPct'))), auprom_mt_demo._t(e, 'supplier'),
               auprom_mt_demo._t(e, 'round'), auprom_mt_demo._t(e, 'status'), ord
        from jsonb_array_elements(auprom_mt_demo._a(c -> 'lines')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';
      insert into auprom_mt_demo.job_money_notes (garage_id, branch_id, job_id, claim_id, legacy_id, category, label, amount, collected_at, position)
        select g, b, jid, clid, nullif(auprom_mt_demo._t(e, 'id'), ''), cat, auprom_mt_demo._t(e, 'label'), auprom_mt_demo._n(e, 'amount'), auprom_mt_demo._t(e, 'collectedAt'), ord
        from (values ('charge', c -> 'charges'), ('extra', c -> 'extras'), ('old_damage', c -> 'oldDamages')) v(cat, arr),
             jsonb_array_elements(auprom_mt_demo._a(v.arr)) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';
      insert into auprom_mt_demo.job_photos (garage_id, branch_id, job_id, album, claim_id, ref, position)
        select g, b, jid, 'claim', clid, r, ord from unnest(auprom_mt_demo._strs(c -> 'album')) with ordinality u(r, ord);
    end loop;

    -- ความเสียหาย
    for c, o in select e, ord from jsonb_array_elements(auprom_mt_demo._a(j -> 'damages')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object' loop
      insert into auprom_mt_demo.job_damages (garage_id, branch_id, job_id, legacy_id, claim_id, area, area_custom, description, severity,
        supply_shop, supply_insurance, part_cost, bill_kind, position)
      values (g, b, jid, nullif(auprom_mt_demo._t(c, 'id'), ''), (claim_map ->> auprom_mt_demo._t(c, 'claimId'))::uuid, auprom_mt_demo._t(c, 'area'),
        auprom_mt_demo._t(c, 'areaCustom'), auprom_mt_demo._t(c, 'description'),
        case when auprom_mt_demo._t(c, 'severity') in ('A','B','C','D') then auprom_mt_demo._t(c, 'severity') end,
        coalesce(c ->> 'supplyShop', 'false') = 'true', coalesce(c ->> 'supplyInsurance', 'false') = 'true', auprom_mt_demo._n(c, 'partCost'),
        case when auprom_mt_demo._t(c, 'billKind') in ('labor','part') then auprom_mt_demo._t(c, 'billKind') else '' end, o)
      returning damage_id into did;
      insert into auprom_mt_demo.job_photos (garage_id, branch_id, job_id, album, damage_id, ref, position)
        select g, b, jid, 'damage', did, r, ord from unnest(auprom_mt_demo._strs(c -> 'photos')) with ordinality u(r, ord);
    end loop;

    for c, o in select e, ord from jsonb_array_elements(auprom_mt_demo._a(j -> 'laborLines')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object' loop
      if auprom_mt_demo._t(c, 'dept') not in ('knock','putty','paint','polish','contract') then skipped := skipped + 1; continue; end if;
      insert into auprom_mt_demo.job_labor_lines (garage_id, branch_id, job_id, dept, amount, days, names, position)
      values (g, b, jid, auprom_mt_demo._t(c, 'dept'), auprom_mt_demo._n(c, 'amount'), auprom_mt_demo._n(c, 'days'), auprom_mt_demo._strs(c -> 'names'), o);
      foreach nm in array auprom_mt_demo._strs(c -> 'names') loop
        sid := auprom_mt_demo._staff(g, nm, null);
        insert into auprom_mt_demo.job_assignments (garage_id, branch_id, job_id, staff_id, duty) values (g, b, jid, sid, 'labor') on conflict do nothing;
      end loop;
    end loop;

    insert into auprom_mt_demo.job_part_lines (garage_id, branch_id, job_id, legacy_id, list, name, approved, bought, kind, position)
      select g, b, jid, nullif(auprom_mt_demo._t(e, 'id'), ''), l, auprom_mt_demo._t(e, 'name'), auprom_mt_demo._n(e, 'approved'), auprom_mt_demo._n(e, 'bought'),
             case when auprom_mt_demo._t(e, 'kind') in ('labor','part') then auprom_mt_demo._t(e, 'kind') else '' end, ord
      from (values ('part', j -> 'partLines'), ('cash', j -> 'cashLines')) v(l, arr),
           jsonb_array_elements(auprom_mt_demo._a(v.arr)) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';

    insert into auprom_mt_demo.job_qc_items (garage_id, branch_id, job_id, legacy_id, phase, label, result, note, position)
      select g, b, jid, nullif(auprom_mt_demo._t(e, 'id'), ''), ph, auprom_mt_demo._t(e, 'label'),
             case when auprom_mt_demo._t(e, 'result') in ('pending','ok','fail') then auprom_mt_demo._t(e, 'result') else 'pending' end,
             auprom_mt_demo._t(e, 'note'), ord
      from (values ('repair', j -> 'qcItems'), ('pre', j -> 'preQcItems')) v(ph, arr),
           jsonb_array_elements(auprom_mt_demo._a(v.arr)) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';

    insert into auprom_mt_demo.job_installments (garage_id, branch_id, job_id, legacy_id, amount, due_at, paid_at, note, position)
      select g, b, jid, nullif(auprom_mt_demo._t(e, 'id'), ''), auprom_mt_demo._n(e, 'amount'), auprom_mt_demo._t(e, 'dueAt'), auprom_mt_demo._t(e, 'paidAt'), auprom_mt_demo._t(e, 'note'), ord
      from jsonb_array_elements(auprom_mt_demo._a(j -> 'installments')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';

    insert into auprom_mt_demo.job_money_notes (garage_id, branch_id, job_id, legacy_id, category, label, amount, collected_at, position)
      select g, b, jid, nullif(auprom_mt_demo._t(e, 'id'), ''), 'charge', auprom_mt_demo._t(e, 'label'), auprom_mt_demo._n(e, 'amount'), auprom_mt_demo._t(e, 'collectedAt'), ord
      from jsonb_array_elements(auprom_mt_demo._a(j -> 'charges')) with ordinality x(e, ord) where jsonb_typeof(e) = 'object';

    insert into auprom_mt_demo.job_photos (garage_id, branch_id, job_id, album, ref, position)
      select g, b, jid, al, r, ord
      from (values ('intake', j -> 'album'), ('after', j -> 'afterAlbum'), ('parts', j -> 'partsAlbum')) v(al, arr),
           unnest(auprom_mt_demo._strs(v.arr)) with ordinality u(r, ord);

    insert into auprom_mt_demo.job_documents (garage_id, branch_id, job_id, legacy_id, kind, name, mime, ref, created_at)
      select g, b, jid, nullif(auprom_mt_demo._t(e, 'id'), ''),
             case when auprom_mt_demo._t(e, 'kind') in ('registration','insurance_policy','price_sheet','requisition','parts_list','damage_quote')
                  then auprom_mt_demo._t(e, 'kind') else 'other' end,
             auprom_mt_demo._t(e, 'name'), auprom_mt_demo._t(e, 'mime'), auprom_mt_demo._t(e, 'dataUrl'), coalesce(auprom_mt_demo._ts(e ->> 'createdAt'), now())
      from jsonb_array_elements(auprom_mt_demo._a(j -> 'docs')) e where jsonb_typeof(e) = 'object';

    -- เอกสารพิมพ์ 4 แบบ: ใบรับรถ (intake) ใบ Job (job_sheet) ใบแจ้งหนี้ (invoice) ใบเสนอราคา (quote)
    insert into auprom_mt_demo.job_print_docs (garage_id, branch_id, job_id, doc_type, doc_key, issued_at, data)
    values (g, b, jid, 'intake', '', auprom_mt_demo._t(j -> 'intake', 'signDate'),
            jsonb_strip_nulls(jsonb_build_object('emcsIntakeNo', j -> 'intake' -> 'emcsIntakeNo', 'showEstimate', j -> 'intake' -> 'showEstimate'))),
           (g, b, jid, 'job_sheet', '', '', '{}'::jsonb);
    for dk, dv in
      select key, value from jsonb_each(case when jsonb_typeof(j -> 'invoiceDocs') = 'object' then j -> 'invoiceDocs' else '{}'::jsonb end)
      union all
      select coalesce(nullif(auprom_mt_demo._t(j -> 'invoiceDoc', 'billTo'), ''), 'customer'), j -> 'invoiceDoc' where jsonb_typeof(j -> 'invoiceDoc') = 'object'
      union all
      select 'extra:' || auprom_mt_demo._t(e, 'id'), jsonb_build_object('title', auprom_mt_demo._t(e, 'title'))
      from jsonb_array_elements(auprom_mt_demo._a(j -> 'extraInvoices')) e where jsonb_typeof(e) = 'object' and auprom_mt_demo._t(e, 'id') <> ''
    loop
      if jsonb_typeof(dv) <> 'object' then continue; end if;
      dno := btrim(auprom_mt_demo._t(dv, 'docNo'));
      if dno <> '' and exists (select 1 from auprom_mt_demo.job_print_docs where garage_id = g and branch_id = b and doc_type = 'invoice' and doc_no = dno) then
        dv := dv || '{"duplicateDocNo": true}'::jsonb; dno := '';
      end if;
      insert into auprom_mt_demo.job_print_docs (garage_id, branch_id, job_id, doc_type, doc_key, doc_no, title, issued_at, hidden, data)
      values (g, b, jid, 'invoice', dk, dno, auprom_mt_demo._t(dv, 'title'), auprom_mt_demo._t(dv, 'issuedAt'),
              dk in (select unnest(auprom_mt_demo._strs(j -> 'invoiceSkip'))), dv)
      on conflict (garage_id, job_id, doc_type, doc_key) do nothing;
    end loop;
    for dk, dv in
      select 'main', coalesce(case when jsonb_typeof(j -> 'quote') = 'object' then j -> 'quote' end, '{}'::jsonb)
      union all
      select key, value from jsonb_each(case when jsonb_typeof(j -> 'quotes') = 'object' then j -> 'quotes' else '{}'::jsonb end)
      union all
      select auprom_mt_demo._t(e, 'id'), jsonb_build_object('title', auprom_mt_demo._t(e, 'title'))
      from jsonb_array_elements(auprom_mt_demo._a(j -> 'extraQuotes')) e where jsonb_typeof(e) = 'object' and auprom_mt_demo._t(e, 'id') <> ''
    loop
      if jsonb_typeof(dv) <> 'object' then continue; end if;
      dno := btrim(auprom_mt_demo._t(dv, 'docNo'));
      if dno <> '' and exists (select 1 from auprom_mt_demo.job_print_docs where garage_id = g and branch_id = b and doc_type = 'quote' and doc_no = dno) then
        dv := dv || '{"duplicateDocNo": true}'::jsonb; dno := '';
      end if;
      insert into auprom_mt_demo.job_print_docs (garage_id, branch_id, job_id, doc_type, doc_key, doc_no, title, issued_at, hidden, data)
      values (g, b, jid, 'quote', dk, dno,
              coalesce(nullif(auprom_mt_demo._t(dv, 'title'), ''), (select auprom_mt_demo._t(e, 'title') from jsonb_array_elements(auprom_mt_demo._a(j -> 'extraQuotes')) e where auprom_mt_demo._t(e, 'id') = dk limit 1), ''),
              auprom_mt_demo._t(dv, 'issuedAt'), dk = 'main' and coalesce(j ->> 'quoteHidden', 'false') = 'true', dv)
      on conflict (garage_id, job_id, doc_type, doc_key) do nothing;
    end loop;
  end loop;

  -- การเคลื่อนไหวสต็อก
  for c in select e from jsonb_array_elements(auprom_mt_demo._a(case when p_stock then shop -> 'stockMoves' end)) e where jsonb_typeof(e) = 'object' loop
    iid := (item_map ->> auprom_mt_demo._t(c, 'itemId'))::uuid;
    if iid is null or auprom_mt_demo._t(c, 'kind') not in ('in','out','adjust')
       or (auprom_mt_demo._t(c, 'kind') <> 'adjust' and abs(auprom_mt_demo._n(c, 'qty')) = 0)
       or (auprom_mt_demo._t(c, 'kind') = 'adjust' and auprom_mt_demo._n(c, 'qty') < 0) then
      skipped := skipped + 1; continue;
    end if;
    insert into auprom_mt_demo.stock_moves (garage_id, branch_id, legacy_id, item_id, kind, qty, unit_cost, job_id, legacy_job_id, plate, note, at)
    values (g, b, nullif(auprom_mt_demo._t(c, 'id'), ''), iid, auprom_mt_demo._t(c, 'kind'),
            case when auprom_mt_demo._t(c, 'kind') = 'adjust' then auprom_mt_demo._n(c, 'qty') else abs(auprom_mt_demo._n(c, 'qty')) end,
            auprom_mt_demo._n(c, 'unitCost'), (job_map ->> auprom_mt_demo._t(c, 'jobId'))::uuid, auprom_mt_demo._t(c, 'jobId'),
            auprom_mt_demo._t(c, 'plate'), auprom_mt_demo._t(c, 'note'), coalesce(auprom_mt_demo._ts(c ->> 'at'), now()));
  end loop;

  -- ไฟล์ media:<id> → ตาราง media (ย้ายตัวไฟล์ไป garages/<garage_id>/media/ เป็นงานฝั่งแอป)
  insert into auprom_mt_demo.media (garage_id, legacy_ref, storage_path)
    select distinct on (ref) g, ref, 'garages/' || g::text || '/media/' || regexp_replace(lower(substr(ref, 7)), '[^a-z0-9._-]', '_', 'g') || '.txt'
    from (select ref from auprom_mt_demo.job_photos where garage_id = g union select ref from auprom_mt_demo.job_documents where garage_id = g) r
    where ref like 'media:_%'
    on conflict do nothing;
  update auprom_mt_demo.job_photos p set media_id = m.media_id from auprom_mt_demo.media m
    where p.garage_id = g and m.garage_id = g and m.legacy_ref = p.ref;
  update auprom_mt_demo.job_documents d set media_id = m.media_id from auprom_mt_demo.media m
    where d.garage_id = g and m.garage_id = g and m.legacy_ref = d.ref;

  -- ตัวนับเลขงาน: ต่อจากเลขสูงสุดเดิมของแต่ละ prefix
  insert into auprom_mt_demo.job_counters (garage_id, branch_id, doc_type, prefix, last_number)
    select g, b, 'job', m[1], max(m[2]::int)
    from (select regexp_match(job_no, '^(.*?)([0-9]{1,9})$') m from auprom_mt_demo.jobs where garage_id = g and job_no <> '') s
    where m is not null
    group by m[1]
  on conflict (garage_id, branch_id, doc_type, prefix) do update set last_number = greatest(auprom_mt_demo.job_counters.last_number, excluded.last_number);

  -- ไฟล์ข้างเคียง
  insert into auprom_mt_demo.job_history (garage_id, legacy_id, branch_id, job_id, job_legacy_id, job_no, plate, action, actor, advisor, crew, created_by_name, changes, at)
    select g, nullif(auprom_mt_demo._t(e, 'id'), ''), b, (job_map ->> auprom_mt_demo._t(e, 'jobId'))::uuid, auprom_mt_demo._t(e, 'jobId'), auprom_mt_demo._t(e, 'jobNumber'),
           auprom_mt_demo._t(e, 'plate'), auprom_mt_demo._t(e, 'action'),
           case when jsonb_typeof(e -> 'actor') = 'object' then e -> 'actor' else '{}'::jsonb end,
           auprom_mt_demo._t(e, 'advisor'), auprom_mt_demo._strs(e -> 'crew'), auprom_mt_demo._t(e, 'createdByName'), auprom_mt_demo._a(e -> 'changes'),
           coalesce(auprom_mt_demo._ts(e ->> 'at'), now())
    from jsonb_array_elements(auprom_mt_demo._a(p_side -> 'history')) e where jsonb_typeof(e) = 'object';
  insert into auprom_mt_demo.device_seats (garage_id, device_id, staff_name, nick, ip, at)
    select g, auprom_mt_demo._t(e, 'deviceId'), auprom_mt_demo._t(e, 'name'), auprom_mt_demo._t(e, 'nick'), auprom_mt_demo._t(e, 'ip'), coalesce(auprom_mt_demo._ts(e ->> 'at'), now())
    from jsonb_array_elements(auprom_mt_demo._a(p_side -> 'deviceSeats')) e
    where jsonb_typeof(e) = 'object' and auprom_mt_demo._t(e, 'deviceId') <> ''
    on conflict do nothing;
  return skipped;
end $$;
revoke all on function auprom_mt_demo._import_into(uuid, uuid, jsonb, jsonb, boolean) from public;

-- p_doc  = เนื้อหา garage.json ทั้งไฟล์ ({ v, ownerKey, shop, customers, jobs, blacklist, savedAt })
-- p_slug = ชื่อย่อของอู่ใน .com (เช่น 'auprom')   p_owner_email = อีเมลเจ้าของ (ได้สิทธิ์ owner)
-- p_side = ไฟล์ข้างเคียง (ไม่บังคับ): { "history": [HistoryEntry...], "deviceSeats": [...] }
-- คืนค่า batch_id (ใช้กับ undo_import)  ถ้า ownerKey นี้ถูก import แล้วจะหยุด
create or replace function auprom_mt_demo.import_garage_json(p_doc jsonb, p_slug text, p_owner_email text default null, p_side jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
#variable_conflict use_column
declare
  shop jsonb := coalesce(p_doc -> 'shop', '{}'::jsonb);
  owner_key text := auprom_mt_demo._t(p_doc, 'ownerKey');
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
  perform set_config('auprom_mt_demo.importing', 'on', true);
  if jsonb_typeof(p_doc) is distinct from 'object' or jsonb_typeof(shop) is distinct from 'object' then
    raise exception 'import: ข้อมูลไม่ใช่ garage.json (ต้องมี shop)';
  end if;
  if owner_key <> '' and exists (select 1 from auprom_mt_demo.garages where legacy_owner_key = owner_key) then
    raise exception 'import: ownerKey นี้ถูก import แล้ว ให้ undo_import ก่อน';
  end if;

  if coalesce(btrim(p_owner_email), '') <> '' then
    insert into auprom_mt_demo.app_users (email) values (lower(btrim(p_owner_email)))
    on conflict (email) do update set email = excluded.email returning user_id into owner_uid;
  end if;

  insert into auprom_mt_demo.garages (slug, name, phone, address, tax_id, owner_user_id, legacy_owner_key)
  values (p_slug, coalesce(nullif(btrim(auprom_mt_demo._t(shop, 'name')), ''), 'อู่พร้อม'), auprom_mt_demo._t(shop, 'phone'),
          auprom_mt_demo._t(shop, 'address'), auprom_mt_demo._t(shop -> 'docs', 'taxId'), owner_uid, nullif(owner_key, ''))
  returning garage_id into g;
  insert into auprom_mt_demo.branches (garage_id, code, name, print_label, is_main)
  values (g, 'HQ', coalesce(nullif(btrim(auprom_mt_demo._t(shop -> 'docs', 'branch')), ''), 'สำนักงานใหญ่'), auprom_mt_demo._t(shop -> 'docs', 'branch'), true)
  returning branch_id into b;
  if owner_uid is not null then
    insert into auprom_mt_demo.memberships (garage_id, user_id, role) values (g, owner_uid, 'owner');
  end if;

  skipped := auprom_mt_demo._import_into(g, b, p_doc, p_side, true);

  select jsonb_object_agg(t, n) into counts from (
    select 'customers' t, count(*) n from auprom_mt_demo.customers where garage_id = g union all
    select 'vehicles', count(*) from auprom_mt_demo.vehicles where garage_id = g union all
    select 'jobs', count(*) from auprom_mt_demo.jobs where garage_id = g union all
    select 'claims', count(*) from auprom_mt_demo.claims where garage_id = g union all
    select 'claim_lines', count(*) from auprom_mt_demo.claim_lines where garage_id = g union all
    select 'staff', count(*) from auprom_mt_demo.staff where garage_id = g union all
    select 'stock_items', count(*) from auprom_mt_demo.stock_items where garage_id = g union all
    select 'stock_moves', count(*) from auprom_mt_demo.stock_moves where garage_id = g union all
    select 'job_photos', count(*) from auprom_mt_demo.job_photos where garage_id = g union all
    select 'job_print_docs', count(*) from auprom_mt_demo.job_print_docs where garage_id = g union all
    select 'job_history', count(*) from auprom_mt_demo.job_history where garage_id = g union all
    select 'duplicate_job_no', count(*) from auprom_mt_demo.jobs where garage_id = g and duplicate_flag union all
    select 'skipped', skipped) s;
  insert into auprom_mt_demo.import_batches (garage_id, source_owner_key, created_garage, counts)
  values (g, owner_key, true, counts) returning batch_id into batch;
  perform set_config('auprom_mt_demo.importing', '', true);
  return batch;
end $$;

-- ย้อนการ import หนึ่งครั้ง: ลบอู่ที่ import สร้างพร้อมข้อมูลทั้งหมดของอู่นั้น (app_users ไม่ถูกลบ เพราะอาจใช้ร่วมกับอู่อื่น)
create or replace function auprom_mt_demo.undo_import(p_batch uuid) returns uuid
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid; created boolean;
begin
  select garage_id, created_garage into g, created from auprom_mt_demo.import_batches where batch_id = p_batch;
  if g is null then raise exception 'undo_import: ไม่พบ batch %', p_batch; end if;
  if not created then raise exception 'undo_import: batch นี้ไม่ได้สร้างอู่ใหม่ ย้อนอัตโนมัติไม่ได้'; end if;
  perform set_config('auprom_mt_demo.importing', 'on', true);
  delete from auprom_mt_demo.garages where garage_id = g;
  perform set_config('auprom_mt_demo.importing', '', true);
  return g;
end $$;

-- ───────── ตรวจความตรงกันหลังย้าย: garage.json เทียบกับแถวที่ import (นับ + checksum) ─────────
-- ใช้ฝั่งเซิร์ฟเวอร์ (service_role) เท่านั้น อ่านอย่างเดียว ไม่แก้ข้อมูล
-- คืนทุกการตรวจเป็นแถว (check_name, expected, actual, ok) แถวที่ ok = false คือส่วนที่ไม่ตรง
-- แถวชื่อลงท้าย (info) คือรายการที่ import ข้ามหรือปรับตามกติกา — ไม่นับเป็นผิด แต่ต้องให้คนตรวจรับทราบ
-- ต้องรันทันทีหลัง import (ก่อนมีการแก้ไขข้อมูลใหม่) เพราะเทียบกับไฟล์ต้นทางที่ยังไม่เปลี่ยน
-- p_doc / p_side ต้องเป็นไฟล์ชุดเดียวกับที่ส่งเข้า import_garage_json
-- p_accept_skips = false (ค่าเริ่มต้น): ถ้า import ข้ามข้อมูลใดไว้ (ใบงาน id ซ้ำ, สต็อกที่อ้าง item หาย, ค่าแรงแผนกไม่รู้จัก ฯลฯ) ถือว่าไม่ตรง
--                  true: ยอมรับการข้ามที่ตรวจรับทราบแล้ว (ยังแสดงจำนวนในรายงาน)
create or replace function auprom_mt_demo.reconcile_garage_json(p_doc jsonb, p_garage uuid, p_side jsonb default '{}'::jsonb, p_accept_skips boolean default false)
returns table (check_name text, expected text, actual text, ok boolean)
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare
  shop jsonb := coalesce(p_doc -> 'shop', '{}'::jsonb);
  kj jsonb; b uuid;
  chk text[]; i int;
  ec bigint; ac bigint; em text; am text;
  lst constant text := $l$('queued','received','inspecting','waiting_parts','repairing','qc','ready','delivered','recovered','cancelled')$l$;
  roles_sql constant text := $r$(values ('owners','owner'),('managers','manager'),('creators','creator'),('accountants','accountant'),('advisors','advisor'),('qcInspectors','qc_inspector'),('mechanics','mechanic'),('contractors','contractor'))$r$;
  specs text[][];
begin
  if not exists (select 1 from auprom_mt_demo.garages where garage_id = p_garage) then
    raise exception 'reconcile: ไม่พบอู่ %', p_garage;
  end if;
  select branch_id into b from auprom_mt_demo.branches where garage_id = p_garage and is_main;
  -- ใบงานที่ import เก็บไว้จริง: ข้ามใบที่ id ซ้ำกับใบก่อนหน้า (เหมือนกติกาใน import)
  select coalesce(jsonb_agg(e order by o), '[]'::jsonb) into kj from (
    select e, o, _t(e, 'id') as id, row_number() over (partition by nullif(_t(e, 'id'), '') order by o) rn
    from jsonb_array_elements(_a(p_doc -> 'jobs')) with ordinality x(e, o) where jsonb_typeof(e) = 'object') s
  where id = '' or rn = 1;

  -- $1 = ใบงานที่เก็บ (kj)  $2 = garage_id  $3 = shop  $4 = p_doc  $5 = p_side  $6 = สาขาหลัก
  specs := array[
    ['อู่: ชื่อ/โทร/ที่อยู่/เลขภาษี/ownerKey/ป้ายสาขา',
     $q$select concat_ws(chr(31), coalesce(nullif(btrim(_t($3,'name')),''),'อู่พร้อม'), _t($3,'phone'), _t($3,'address'), _t($3->'docs','taxId'), _t($4,'ownerKey'), coalesce(nullif(btrim(_t($3->'docs','branch')),''),'สำนักงานใหญ่'), _t($3->'docs','branch'))$q$,
     $q$select concat_ws(chr(31), g.name, g.phone, g.address, g.tax_id, coalesce(g.legacy_owner_key,''), br.name, br.print_label) from auprom_mt_demo.garages g join auprom_mt_demo.branches br on br.garage_id=g.garage_id and br.is_main where g.garage_id=$2$q$],
    ['ตั้งค่าอู่ (หัวเอกสาร + รายการ QC)',
     $q$select concat_ws(chr(31), (case when jsonb_typeof($3->'docs')='object' then ($3->'docs') - 'branch' else '{}'::jsonb end)::text, array_to_string(_strs($3->'repairQc'), chr(30)), array_to_string(_strs($3->'preQc'), chr(30)))$q$,
     $q$select concat_ws(chr(31), doc_settings::text, array_to_string(repair_qc, chr(30)), array_to_string(pre_qc, chr(30))) from auprom_mt_demo.garage_settings where garage_id=$2$q$],
    ['ตั้งค่าแจ้งเตือน',
     $q$select concat_ws(chr(31), least(30, greatest(0, coalesce(nullif(_n($3,'alertLeadDays'),0),1)))::int::text, (coalesce($3->>'browserNotify','false')='true')::text, (coalesce($3->>'showQcBell','true')<>'false')::text, array_to_string(_strs($3->'dismissedAlerts'), chr(30)))$q$,
     $q$select concat_ws(chr(31), alert_lead_days::text, browser_notify::text, show_qc_bell::text, array_to_string(dismissed_alerts, chr(30))) from auprom_mt_demo.notification_settings where garage_id=$2 and user_id is null$q$],
    ['บริษัทประกัน',
     $q$select n||'@'||o from (select n, o, row_number() over (partition by lower(btrim(n)) order by o) rn from unnest(_strs($3->'insurers')) with ordinality u(n,o)) s where rn=1$q$,
     $q$select name||'@'||position from auprom_mt_demo.insurers where garage_id=$2$q$],
    ['ยี่ห้อรถ',
     $q$select n||'@'||o from (select n, o, row_number() over (partition by lower(btrim(n)) order by o) rn from unnest(_strs($3->'brands')) with ordinality u(n,o)) s where rn=1$q$,
     $q$select name||'@'||position from auprom_mt_demo.car_brands where garage_id=$2$q$],
    ['รายการอะไหล่มาตรฐาน',
     $q$select n||'@'||o from (select n, o, row_number() over (partition by lower(btrim(n)) order by o) rn from unnest(_strs($3->'parts')) with ordinality u(n,o)) s where rn=1$q$,
     $q$select name||'@'||position from auprom_mt_demo.part_catalog where garage_id=$2$q$],
    ['พนักงาน + บทบาท',
     format($q$select nm||':'||array_to_string(array(select distinct r from sn s2 where s2.nm=s.nm and s2.r is not null order by 1), ',') from (select distinct nm from sn) s$q$),
     $q$select lower(btrim(display_name))||':'||array_to_string(roles, ',') from auprom_mt_demo.staff where garage_id=$2$q$],
    ['ลูกค้า',
     $q$select concat_ws(chr(31), coalesce(id,''), _t(e,'name'), _t(e,'phone'), _t(e,'lineId'), _t(e,'email'), _t(e,'address'), _t(e,'taxId'), _t(e,'notes'))
        from (select e, nullif(_t(e,'id'),'') id, row_number() over (partition by nullif(_t(e,'id'),'') order by o) rn
              from jsonb_array_elements(_a($4->'customers')) with ordinality x(e,o) where jsonb_typeof(e)='object') s where id is null or rn=1$q$,
     $q$select concat_ws(chr(31), coalesce(legacy_id,''), name, phone, line_id, email, address, tax_id, notes) from auprom_mt_demo.customers where garage_id=$2$q$],
    ['บัญชีดำ',
     $q$select concat_ws(chr(31), _t(e,'id'), _t(e,'name'), _t(e,'phone'), _t(e,'plate'), _t(e,'notes')) from jsonb_array_elements(_a($4->'blacklist')) e where jsonb_typeof(e)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(legacy_id,''), name, phone, plate, notes) from auprom_mt_demo.blacklist_entries where garage_id=$2$q$],
    ['ใบงาน (ฟิลด์หลัก)',
     format($q$select concat_ws(chr(31), _t(j,'id'), btrim(_t(j,'jobNumber')),
        case when _t(j,'status') in %s then _t(j,'status') else 'received' end,
        case when _t(j,'jobType')='insurance' then 'insurance' else 'cash' end,
        _t(j,'plate'), _t(j,'mileage'), _t(j,'insuranceCompany'), _t(j,'claimNumber'), _t(j,'advisor'), _t(j,'mechanic'), _t(j,'notes'),
        round(_n(j,'costParts'),2)::text, round(_n(j,'costLabor'),2)::text, round(_n(j,'costOther'),2)::text, _t(j,'costOtherNote'),
        round(_n(j,'quotedPrice'),2)::text, round(_n(j,'discount'),2)::text, round(_n(j,'paidAmount'),2)::text, round(_n(j,'approvedAmount'),2)::text,
        coalesce(_ts(j->>'receivedAt')::text,''), _t(j,'appointmentAt'), _t(j,'promisedAt'), _t(j,'deliveredAt'), _t(j,'paidAt'), _t(j,'approvedAt'),
        _t(j,'qcBy'), _t(j,'qcAt'), _t(j,'qcNotes'), _t(j,'qcEnteredAt'))
        from jsonb_array_elements($1) j$q$, lst),
     $q$select concat_ws(chr(31), coalesce(legacy_id,''), job_no, status, job_type, plate, mileage, insurance_company, claim_number, advisor_name, mechanic_name, notes,
        round(cost_parts,2)::text, round(cost_labor,2)::text, round(cost_other,2)::text, cost_other_note,
        round(quoted_price,2)::text, round(discount,2)::text, round(paid_amount,2)::text, round(approved_amount,2)::text,
        coalesce(received_at::text,''), appointment_at, promised_at, delivered_at, paid_at, approved_at, qc_by, qc_at, qc_notes, qc_entered_at)
        from auprom_mt_demo.jobs where garage_id=$2$q$],
    ['ใบงาน (ใบรับรถ intake + ฟิลด์เสริม extra)',
     $q$select concat_ws(chr(31), _t(j,'id'), (case when jsonb_typeof(j->'intake')='object' then j->'intake' else '{}'::jsonb end)::text,
        (j - array['id','jobNumber','plate','brand','model','year','color','mileage','customerId','jobType','insuranceCompany','claimNumber','status','receivedAt','appointmentAt','promisedAt','deliveredAt','advisor','mechanic','notes','workLines','damages','album','afterAlbum','partsAlbum','claims','docs','qcStatus','qcBy','qcAt','qcNotes','qcItems','preQcItems','qcEnteredAt','laborLines','partLines','cashLines','costParts','costLabor','costOther','costOtherNote','quotedPrice','discount','paidAmount','approvedAmount','paidAt','approvedAt','installments','charges','moneyPayStatus','moneyNote','createdAt','updatedAt','createdBy','updatedBy','vin','variant','intake','invoiceDoc','invoiceDocs','invoiceSkip','extraInvoices','quoteHidden','extraQuotes','quotes','quote'])::text)
        from jsonb_array_elements($1) j$q$,
     $q$select concat_ws(chr(31), coalesce(legacy_id,''), intake::text, extra::text) from auprom_mt_demo.jobs where garage_id=$2$q$],
    ['ใบงาน: ผูกลูกค้า/รถ',
     $q$select concat_ws(chr(31), _t(j,'id'), coalesce(nullif(_t(j,'customerId'),''),'-'), upper(regexp_replace(_t(j,'plate'),'[\s\-\.]','','g')))
        from jsonb_array_elements($1) j$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), coalesce((select c.legacy_id from auprom_mt_demo.customers c where c.garage_id=j.garage_id and c.customer_id=j.customer_id),'-'),
        coalesce((select v.plate_key from auprom_mt_demo.vehicles v where v.garage_id=j.garage_id and v.vehicle_id=j.vehicle_id),''))
        from auprom_mt_demo.jobs j where j.garage_id=$2$q$],
    ['งานในใบงาน (workLines)',
     $q$select concat_ws(chr(31), _t(j,'id'), o::text, _t(e,'id'), _t(e,'text')) from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'workLines')) with ordinality x(e,o) where jsonb_typeof(e)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), l.position::text, coalesce(l.legacy_id,''), l.text) from auprom_mt_demo.job_work_lines l join auprom_mt_demo.jobs j using (garage_id, job_id) where l.garage_id=$2$q$],
    ['เคลมประกัน',
     $q$select concat_ws(chr(31), _t(j,'id'), _t(c,'id'), _t(c,'title'), _t(c,'claimNumber'), _t(c,'insuranceCompany'), case when _t(c,'paymentStatus') in ('priced','claimed','paid') then _t(c,'paymentStatus') else 'priced' end,
        round(_n(c,'quotedPrice'),2)::text, round(_n(c,'paidAmount'),2)::text, round(_n(c,'costParts'),2)::text, round(_n(c,'costLabor'),2)::text, _t(c,'paidAt'), _t(c,'notes'),
        (c - array['id','title','claimNumber','insuranceCompany','source','paymentStatus','damageLevel','costParts','costLabor','costOther','costOtherNote','quotedPrice','discount','paidAmount','paymentDueAt','paidAt','approvedAt','notes','damages','extras','oldDamages','charges','album','lines','comments'])::text,
        _a(c->'damages')::text, _a(c->'comments')::text)
        from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'claims')) c where jsonb_typeof(c)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), coalesce(c.legacy_id,''), c.title, c.claim_no, c.insurance_company, c.payment_status,
        round(c.quoted_price,2)::text, round(c.paid_amount,2)::text, round(c.cost_parts,2)::text, round(c.cost_labor,2)::text, c.paid_at, c.notes,
        c.emcs::text, c.parts::text, c.comments::text)
        from auprom_mt_demo.claims c join auprom_mt_demo.jobs j using (garage_id, job_id) where c.garage_id=$2$q$],
    ['รายการเคลม (claim lines)',
     $q$select concat_ws(chr(31), _t(j,'id'), _t(c,'id'), ord::text, coalesce(nullif(_n(e,'no'),0), ord)::int::text, case when _t(e,'kind') in ('labor','part','other') then _t(e,'kind') else 'other' end,
        _t(e,'partNo'), _t(e,'item'), round(_n(e,'qty'),2)::text, round(_n(e,'fullPrice'),2)::text, round(_n(e,'quoted'),2)::text, round(_n(e,'approved'),2)::text, _t(e,'supplier'), _t(e,'status'))
        from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'claims')) c cross join lateral jsonb_array_elements(_a(c->'lines')) with ordinality x(e,ord)
        where jsonb_typeof(c)='object' and jsonb_typeof(e)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), coalesce(c.legacy_id,''), l.position::text, l.line_no::text, l.kind, l.part_no, l.item, round(l.qty,2)::text, round(l.full_price,2)::text, round(l.quoted,2)::text, round(l.approved,2)::text, l.supplier, l.status)
        from auprom_mt_demo.claim_lines l join auprom_mt_demo.claims c using (garage_id, claim_id) join auprom_mt_demo.jobs j on j.garage_id=c.garage_id and j.job_id=c.job_id where l.garage_id=$2$q$],
    ['ความเสียหาย (damages)',
     $q$select concat_ws(chr(31), _t(j,'id'), ord::text, _t(e,'id'), _t(e,'area'), _t(e,'description'), coalesce(case when _t(e,'severity') in ('A','B','C','D') then _t(e,'severity') end,'-'), round(_n(e,'partCost'),2)::text, (coalesce(e->>'supplyShop','false')='true')::text, (coalesce(e->>'supplyInsurance','false')='true')::text)
        from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'damages')) with ordinality x(e,ord) where jsonb_typeof(e)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), d.position::text, coalesce(d.legacy_id,''), d.area, d.description, coalesce(d.severity,'-'), round(d.part_cost,2)::text, d.supply_shop::text, d.supply_insurance::text)
        from auprom_mt_demo.job_damages d join auprom_mt_demo.jobs j using (garage_id, job_id) where d.garage_id=$2$q$],
    ['ค่าแรงตามแผนก (laborLines)',
     $q$select concat_ws(chr(31), _t(j,'id'), ord::text, _t(e,'dept'), round(_n(e,'amount'),2)::text, round(_n(e,'days'),2)::text, array_to_string(_strs(e->'names'), chr(30)))
        from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'laborLines')) with ordinality x(e,ord)
        where jsonb_typeof(e)='object' and _t(e,'dept') in ('knock','putty','paint','polish','contract')$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), l.position::text, l.dept, round(l.amount,2)::text, round(l.days,2)::text, array_to_string(l.names, chr(30)))
        from auprom_mt_demo.job_labor_lines l join auprom_mt_demo.jobs j using (garage_id, job_id) where l.garage_id=$2$q$],
    ['รายการอะไหล่ (partLines/cashLines)',
     $q$select concat_ws(chr(31), _t(j,'id'), l, ord::text, _t(e,'id'), _t(e,'name'), round(_n(e,'approved'),2)::text, round(_n(e,'bought'),2)::text, case when _t(e,'kind') in ('labor','part') then _t(e,'kind') else '' end)
        from jsonb_array_elements($1) j cross join lateral (values ('part', j->'partLines'), ('cash', j->'cashLines')) v(l, arr)
        cross join lateral jsonb_array_elements(_a(v.arr)) with ordinality x(e,ord) where jsonb_typeof(e)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), p.list, p.position::text, coalesce(p.legacy_id,''), p.name, round(p.approved,2)::text, round(p.bought,2)::text, p.kind)
        from auprom_mt_demo.job_part_lines p join auprom_mt_demo.jobs j using (garage_id, job_id) where p.garage_id=$2$q$],
    ['รายการ QC',
     $q$select concat_ws(chr(31), _t(j,'id'), ph, ord::text, _t(e,'label'), case when _t(e,'result') in ('pending','ok','fail') then _t(e,'result') else 'pending' end, _t(e,'note'))
        from jsonb_array_elements($1) j cross join lateral (values ('repair', j->'qcItems'), ('pre', j->'preQcItems')) v(ph, arr)
        cross join lateral jsonb_array_elements(_a(v.arr)) with ordinality x(e,ord) where jsonb_typeof(e)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), q.phase, q.position::text, q.label, q.result, q.note)
        from auprom_mt_demo.job_qc_items q join auprom_mt_demo.jobs j using (garage_id, job_id) where q.garage_id=$2$q$],
    ['งวดผ่อน (installments)',
     $q$select concat_ws(chr(31), _t(j,'id'), ord::text, round(_n(e,'amount'),2)::text, _t(e,'dueAt'), _t(e,'paidAt'), _t(e,'note'))
        from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'installments')) with ordinality x(e,ord) where jsonb_typeof(e)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), n.position::text, round(n.amount,2)::text, n.due_at, n.paid_at, n.note)
        from auprom_mt_demo.job_installments n join auprom_mt_demo.jobs j using (garage_id, job_id) where n.garage_id=$2$q$],
    ['ค่าใช้จ่าย/เงินพิเศษ (charges, extras, oldDamages)',
     $q$select concat_ws(chr(31), _t(j,'id'), '-', 'charge', ord::text, _t(e,'label'), round(_n(e,'amount'),2)::text, _t(e,'collectedAt'))
        from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'charges')) with ordinality x(e,ord) where jsonb_typeof(e)='object'
        union all
        select concat_ws(chr(31), _t(j,'id'), _t(c,'id'), cat, ord::text, _t(e,'label'), round(_n(e,'amount'),2)::text, _t(e,'collectedAt'))
        from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'claims')) c
        cross join lateral (values ('charge', c->'charges'), ('extra', c->'extras'), ('old_damage', c->'oldDamages')) v(cat, arr)
        cross join lateral jsonb_array_elements(_a(v.arr)) with ordinality x(e,ord) where jsonb_typeof(c)='object' and jsonb_typeof(e)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), case when m.claim_id is null then '-' else coalesce((select c.legacy_id from auprom_mt_demo.claims c where c.garage_id=m.garage_id and c.claim_id=m.claim_id),'') end,
        m.category, m.position::text, m.label, round(m.amount,2)::text, m.collected_at)
        from auprom_mt_demo.job_money_notes m join auprom_mt_demo.jobs j using (garage_id, job_id) where m.garage_id=$2$q$],
    ['รูปภาพ (ทุกอัลบั้ม)',
     $q$select concat_ws(chr(31), _t(j,'id'), al, r, ord::text)
        from jsonb_array_elements($1) j cross join lateral (values ('intake', j->'album'), ('after', j->'afterAlbum'), ('parts', j->'partsAlbum')) v(al, arr)
        cross join lateral unnest(_strs(v.arr)) with ordinality u(r, ord)
        union all
        select concat_ws(chr(31), _t(j,'id'), 'claim', r, ord::text)
        from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'claims')) c cross join lateral unnest(_strs(c->'album')) with ordinality u(r, ord) where jsonb_typeof(c)='object'
        union all
        select concat_ws(chr(31), _t(j,'id'), 'damage', r, ord::text)
        from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'damages')) d cross join lateral unnest(_strs(d->'photos')) with ordinality u(r, ord) where jsonb_typeof(d)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), p.album, p.ref, p.position::text) from auprom_mt_demo.job_photos p join auprom_mt_demo.jobs j using (garage_id, job_id) where p.garage_id=$2$q$],
    ['เอกสารแนบ (job docs)',
     $q$select concat_ws(chr(31), _t(j,'id'), _t(e,'id'), case when _t(e,'kind') in ('registration','insurance_policy','price_sheet','requisition','parts_list','damage_quote') then _t(e,'kind') else 'other' end, _t(e,'name'), _t(e,'mime'), _t(e,'dataUrl'))
        from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'docs')) e where jsonb_typeof(e)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), coalesce(d.legacy_id,''), d.kind, d.name, d.mime, d.ref) from auprom_mt_demo.job_documents d join auprom_mt_demo.jobs j using (garage_id, job_id) where d.garage_id=$2$q$],
    ['เอกสารพิมพ์ 4 แบบ (รับรถ/ใบ Job/ใบแจ้งหนี้/ใบเสนอราคา: ชุดคีย์ต่อใบงาน)',
     $q$select concat_ws(chr(31), _t(j,'id'), 'intake', '') from jsonb_array_elements($1) j
        union all select concat_ws(chr(31), _t(j,'id'), 'job_sheet', '') from jsonb_array_elements($1) j
        union all select concat_ws(chr(31), id, 'invoice', k) from (
          select distinct _t(j,'id') id, k from jsonb_array_elements($1) j cross join lateral (
            select key k from jsonb_each(case when jsonb_typeof(j->'invoiceDocs')='object' then j->'invoiceDocs' else '{}'::jsonb end) where jsonb_typeof(value)='object'
            union select coalesce(nullif(_t(j->'invoiceDoc','billTo'),''),'customer') where jsonb_typeof(j->'invoiceDoc')='object'
            union select 'extra:'||_t(e,'id') from jsonb_array_elements(_a(j->'extraInvoices')) e where jsonb_typeof(e)='object' and _t(e,'id')<>'') kk) d
        union all select concat_ws(chr(31), id, 'quote', k) from (
          select distinct _t(j,'id') id, k from jsonb_array_elements($1) j cross join lateral (
            select 'main' k
            union select key from jsonb_each(case when jsonb_typeof(j->'quotes')='object' then j->'quotes' else '{}'::jsonb end) where jsonb_typeof(value)='object'
            union select _t(e,'id') from jsonb_array_elements(_a(j->'extraQuotes')) e where jsonb_typeof(e)='object' and _t(e,'id')<>'') kk) d$q$,
     $q$select concat_ws(chr(31), coalesce(j.legacy_id,''), p.doc_type, p.doc_key) from auprom_mt_demo.job_print_docs p join auprom_mt_demo.jobs j using (garage_id, job_id) where p.garage_id=$2$q$],
    ['เลขที่เอกสาร ใบแจ้งหนี้/ใบเสนอราคา (เลขที่ไม่ซ้ำทั้งหมดต้องยังอยู่)',
     $q$select distinct ty||chr(31)||dn from (
          select 'invoice' ty, btrim(_t(v,'docNo')) dn from jsonb_array_elements($1) j cross join lateral (
            select value v from jsonb_each(case when jsonb_typeof(j->'invoiceDocs')='object' then j->'invoiceDocs' else '{}'::jsonb end)
            union all select j->'invoiceDoc' where jsonb_typeof(j->'invoiceDoc')='object') s where jsonb_typeof(v)='object'
          union all
          select 'quote', btrim(_t(v,'docNo')) from jsonb_array_elements($1) j cross join lateral (
            select case when jsonb_typeof(j->'quote')='object' then j->'quote' else '{}'::jsonb end v
            union all select value from jsonb_each(case when jsonb_typeof(j->'quotes')='object' then j->'quotes' else '{}'::jsonb end)) s where jsonb_typeof(v)='object') q where dn<>''$q$,
     $q$select distinct doc_type||chr(31)||doc_no from auprom_mt_demo.job_print_docs where garage_id=$2 and doc_type in ('invoice','quote') and doc_no<>''
        union select distinct doc_type||chr(31)||btrim(data->>'docNo') from auprom_mt_demo.job_print_docs where garage_id=$2 and doc_type in ('invoice','quote') and data->>'duplicateDocNo'='true' and btrim(coalesce(data->>'docNo',''))<>''$q$],
    ['สต็อก: รายการ (ชื่อ/หน่วย/คงเหลือ/ขั้นต่ำ/ต้นทุน/ที่เก็บ/SKU)',
     $q$select concat_ws(chr(31), coalesce(id,''), _t(e,'name'), case when _t(e,'sku')<>'' and srn>1 then '' else _t(e,'sku') end, _t(e,'unit'), round(_n(e,'qty'),3)::text, round(_n(e,'minQty'),3)::text, round(_n(e,'cost'),2)::text, _t(e,'location'))
        from (select e, id, row_number() over (partition by lower(_t(e,'sku')) order by o) srn from (
                select e, o, nullif(_t(e,'id'),'') id, row_number() over (partition by nullif(_t(e,'id'),'') order by o) rn
                from jsonb_array_elements(_a($3->'stockItems')) with ordinality x(e,o) where jsonb_typeof(e)='object' and btrim(_t(e,'name'))<>'') s0
              where id is null or rn=1) s$q$,
     $q$select concat_ws(chr(31), coalesce(legacy_id,''), name, sku, unit, round(qty,3)::text, round(min_qty,3)::text, round(cost,2)::text, location) from auprom_mt_demo.stock_items where garage_id=$2$q$],
    ['สต็อก: การเคลื่อนไหว (รับเข้า/ตัด/ปรับ + ผูกใบงาน)',
     $q$select concat_ws(chr(31), _t(e,'itemId'), _t(e,'id'), _t(e,'kind'), round(case when _t(e,'kind')='adjust' then _n(e,'qty') else abs(_n(e,'qty')) end,3)::text, round(_n(e,'unitCost'),2)::text,
          _t(e,'jobId'), (nullif(_t(e,'jobId'),'') is not null and exists (select 1 from jsonb_array_elements($1) jj where _t(jj,'id')=_t(e,'jobId')))::text, _t(e,'plate'), _t(e,'note'))
        from jsonb_array_elements(_a($3->'stockMoves')) e
        where jsonb_typeof(e)='object'
          and _t(e,'itemId') in (select _t(i,'id') from (
                select i, row_number() over (partition by nullif(_t(i,'id'),'') order by o) rn from jsonb_array_elements(_a($3->'stockItems')) with ordinality x(i,o)
                where jsonb_typeof(i)='object' and btrim(_t(i,'name'))<>'' and _t(i,'id')<>'') k where rn=1)
          and _t(e,'kind') in ('in','out','adjust')
          and not (_t(e,'kind')<>'adjust' and abs(_n(e,'qty'))=0) and not (_t(e,'kind')='adjust' and _n(e,'qty')<0)$q$,
     $q$select concat_ws(chr(31), i.legacy_id, coalesce(m.legacy_id,''), m.kind, round(m.qty,3)::text, round(m.unit_cost,2)::text, m.legacy_job_id, (m.job_id is not null)::text, m.plate, m.note)
        from auprom_mt_demo.stock_moves m join auprom_mt_demo.stock_items i on i.garage_id=m.garage_id and i.item_id=m.item_id where m.garage_id=$2$q$],
    ['ไฟล์รูป media (ref → path ใหม่ garages/<id>/media/)',
     $q$select distinct r||chr(31)||'garages/'||$2::text||'/media/'||regexp_replace(lower(substr(r,7)),'[^a-z0-9._-]','_','g')||'.txt' from (
          select r from (
            select r from jsonb_array_elements($1) j cross join lateral (values (j->'album'),(j->'afterAlbum'),(j->'partsAlbum')) v(arr) cross join lateral unnest(_strs(v.arr)) r
            union all select r from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'claims')) c cross join lateral unnest(_strs(c->'album')) r where jsonb_typeof(c)='object'
            union all select r from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'damages')) d cross join lateral unnest(_strs(d->'photos')) r where jsonb_typeof(d)='object'
            union all select _t(e,'dataUrl') from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'docs')) e where jsonb_typeof(e)='object') a
          where r like 'media:_%') m$q$,
     $q$select legacy_ref||chr(31)||storage_path from auprom_mt_demo.media where garage_id=$2 and legacy_ref is not null$q$],
    ['ไฟล์ข้างเคียง: ประวัติแก้ไขใบงาน',
     $q$select concat_ws(chr(31), _t(e,'id'), _t(e,'jobNumber'), _t(e,'plate'), _t(e,'action')) from jsonb_array_elements(_a($5->'history')) e where jsonb_typeof(e)='object'$q$,
     $q$select concat_ws(chr(31), coalesce(legacy_id,''), job_no, plate, action) from auprom_mt_demo.job_history where garage_id=$2$q$],
    ['ไฟล์ข้างเคียง: เครื่องที่ผูกชื่อ (device seats)',
     $q$select distinct _t(e,'deviceId') from jsonb_array_elements(_a($5->'deviceSeats')) e where jsonb_typeof(e)='object' and _t(e,'deviceId')<>''$q$,
     $q$select device_id from auprom_mt_demo.device_seats where garage_id=$2$q$],
    ['ยอดเงินรวม (ใบงาน + งวดผ่อน + ค่าใช้จ่าย + เคลม)',
     $q$select concat_ws(chr(31),
          (select round(coalesce(sum(_n(j,'quotedPrice')),0),2) from jsonb_array_elements($1) j), (select round(coalesce(sum(_n(j,'discount')),0),2) from jsonb_array_elements($1) j),
          (select round(coalesce(sum(_n(j,'paidAmount')),0),2) from jsonb_array_elements($1) j), (select round(coalesce(sum(_n(j,'approvedAmount')),0),2) from jsonb_array_elements($1) j),
          (select round(coalesce(sum(_n(e,'amount')),0),2) from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'installments')) e where jsonb_typeof(e)='object'),
          (select round(coalesce(sum(_n(e,'amount')),0),2) from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'installments')) e where jsonb_typeof(e)='object' and _t(e,'paidAt')<>''),
          (select round(coalesce(sum(_n(c,'quotedPrice')),0),2) from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'claims')) c where jsonb_typeof(c)='object'),
          (select round(coalesce(sum(_n(c,'paidAmount')),0),2) from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'claims')) c where jsonb_typeof(c)='object'))$q$,
     $q$select concat_ws(chr(31),
          (select round(coalesce(sum(quoted_price),0),2) from auprom_mt_demo.jobs where garage_id=$2), (select round(coalesce(sum(discount),0),2) from auprom_mt_demo.jobs where garage_id=$2),
          (select round(coalesce(sum(paid_amount),0),2) from auprom_mt_demo.jobs where garage_id=$2), (select round(coalesce(sum(approved_amount),0),2) from auprom_mt_demo.jobs where garage_id=$2),
          (select round(coalesce(sum(amount),0),2) from auprom_mt_demo.job_installments where garage_id=$2),
          (select round(coalesce(sum(amount),0),2) from auprom_mt_demo.job_installments where garage_id=$2 and paid_at<>''),
          (select round(coalesce(sum(quoted_price),0),2) from auprom_mt_demo.claims where garage_id=$2), (select round(coalesce(sum(paid_amount),0),2) from auprom_mt_demo.claims where garage_id=$2))$q$],
    ['ตารางรับเงิน payments (import ไม่สร้างรายการ — ยอดเงินเดิมอยู่ที่ใบงาน/งวดผ่อน ตามข้อมูลต้นทาง)',
     $q$select 'none' where false$q$,
     $q$select 'row' from auprom_mt_demo.payments where garage_id=$2$q$]
  ];

  for i in 1 .. array_length(specs, 1) loop
    if specs[i][1] = 'พนักงาน + บทบาท' then
      execute format($f$with sn as (
          select lower(btrim(n)) nm, r from (
            select n, v.r from %s v(k, r) cross join lateral unnest(_strs($3->v.k)) n
            union all select _t(j,'advisor'), null from jsonb_array_elements($1) j
            union all select _t(j,'mechanic'), null from jsonb_array_elements($1) j
            union all select _t(j,'qcBy'), null from jsonb_array_elements($1) j
            union all select n, null from jsonb_array_elements($1) j cross join lateral jsonb_array_elements(_a(j->'laborLines')) l cross join lateral unnest(_strs(l->'names')) n
                      where jsonb_typeof(l)='object' and _t(l,'dept') in ('knock','putty','paint','polish','contract')
          ) q where btrim(n) <> '')
          select count(*), md5(coalesce(string_agg(t, E'\n' order by t), '')) from (%s) z(t)$f$, roles_sql, specs[i][2])
        into ec, em using kj, p_garage, shop, p_doc, p_side, b;
    else
      execute format($f$select count(*), md5(coalesce(string_agg(t, E'\n' order by t), '')) from (%s) z(t)$f$, specs[i][2])
        into ec, em using kj, p_garage, shop, p_doc, p_side, b;
    end if;
    execute format($f$select count(*), md5(coalesce(string_agg(t, E'\n' order by t), '')) from (%s) z(t)$f$, specs[i][3])
      into ac, am using kj, p_garage, shop, p_doc, p_side, b;
    check_name := specs[i][1] || ' — จำนวน'; expected := ec::text; actual := ac::text; ok := ec = ac; return next;
    check_name := specs[i][1] || ' — checksum'; expected := em; actual := am; ok := em = am; return next;
  end loop;

  -- รายการที่ import ข้ามหรือปรับตามกติกา (info)
  check_name := 'ใบงานที่ถูกข้ามเพราะ id ซ้ำ (ต้องเป็น 0 เว้นแต่ยอมรับการข้าม)';
  expected := '0'; actual := ((select count(*) from jsonb_array_elements(_a(p_doc -> 'jobs')) e where jsonb_typeof(e) = 'object') - jsonb_array_length(kj))::text;
  ok := expected = actual or p_accept_skips; return next;
  check_name := 'เลขใบงานซ้ำที่ติดธง duplicate_flag (info)';
  expected := (select count(*) from (select row_number() over (partition by btrim(_t(e, 'jobNumber')) order by o) rn, btrim(_t(e, 'jobNumber')) n
                                     from jsonb_array_elements(kj) with ordinality x(e, o)) s where n <> '' and rn > 1)::text;
  actual := (select count(*) from auprom_mt_demo.jobs where garage_id = p_garage and duplicate_flag)::text;
  ok := expected = actual; return next;
  check_name := 'สต็อกรายการที่ถูกข้าม (ไม่มีชื่อ/id ซ้ำ) (ต้องเป็น 0 เว้นแต่ยอมรับการข้าม)';
  expected := '0';
  actual := ((select count(*) from jsonb_array_elements(_a(shop -> 'stockItems')) e where jsonb_typeof(e) = 'object')
             - (select count(*) from auprom_mt_demo.stock_items where garage_id = p_garage))::text;
  ok := expected = actual or p_accept_skips; return next;
  check_name := 'สต็อกการเคลื่อนไหวที่ถูกข้าม (item หาย/จำนวนผิด) (ต้องเป็น 0 เว้นแต่ยอมรับการข้าม)';
  expected := '0';
  actual := ((select count(*) from jsonb_array_elements(_a(shop -> 'stockMoves')) e where jsonb_typeof(e) = 'object')
             - (select count(*) from auprom_mt_demo.stock_moves where garage_id = p_garage))::text;
  ok := expected = actual or p_accept_skips; return next;
  check_name := 'ค่าแรงที่ถูกข้าม (แผนกไม่รู้จัก) (ต้องเป็น 0 เว้นแต่ยอมรับการข้าม)';
  expected := '0';
  actual := ((select count(*) from jsonb_array_elements(kj) j cross join lateral jsonb_array_elements(_a(j -> 'laborLines')) l where jsonb_typeof(l) = 'object')
             - (select count(*) from auprom_mt_demo.job_labor_lines where garage_id = p_garage))::text;
  ok := expected = actual or p_accept_skips; return next;
  check_name := 'รูป/เอกสารที่ยังไม่ผูกไฟล์ media ทั้งที่เป็น media: (ต้องเป็น 0)';
  expected := '0';
  actual := ((select count(*) from auprom_mt_demo.job_photos where garage_id = p_garage and ref like 'media:_%' and media_id is null)
             + (select count(*) from auprom_mt_demo.job_documents where garage_id = p_garage and ref like 'media:_%' and media_id is null))::text;
  ok := expected = actual; return next;
  check_name := 'รูปที่ไม่ใช่ media: (ลิงก์ภายนอก/ค่าอื่น) คงค่าเดิม (info)';
  expected := (select count(*) from auprom_mt_demo.job_photos where garage_id = p_garage and ref <> '' and ref not like 'media:_%')::text;
  actual := expected; ok := true; return next;
  return;
end $$;

-- ───────── แอปใช้ฐานข้อมูลนี้โดยตรง: อ่าน/บันทึกทั้งอู่เป็นก้อนเดียวรูปแบบเดิมของแอป ─────────
-- app_export_garage(): SECURITY INVOKER → RLS ตัดข้อมูลตามสิทธิ์ผู้เรียกเอง (ช่างเห็นเฉพาะใบงานตัวเอง ฯลฯ)
-- app_save_garage(doc): SECURITY DEFINER → ตรวจสิทธิ์ในอู่ที่เลือก แล้วเขียนทับข้อมูลธุรกิจของอู่ด้วย _import_into
--   job_id เดิมคงไว้ (ประวัติ/การเงิน/สต็อกยังผูกใบงานเดิม) ; ไม่มีสิทธิ์สต็อก → ไม่แตะสต็อก ; ไม่ใช่ admin → ไม่แตะตั้งค่าอู่
create or replace function auprom_mt_demo._iso(t timestamptz) returns text language sql immutable set search_path = pg_catalog as $$
  select case when t is null then '' else to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end
$$;

create or replace function auprom_mt_demo.app_export_garage(p_garage uuid default null) returns jsonb
language plpgsql stable security invoker set search_path = pg_catalog, auprom_mt_demo as $$
declare
  g uuid := coalesce(p_garage, auprom_mt_demo.active_garage_id());
  gr record; shop jsonb; out jsonb;
begin
  if g is null then raise exception 'ยังไม่ได้เลือกอู่' using errcode = '42501'; end if;
  select * into gr from auprom_mt_demo.garages where garage_id = g;
  if not found then raise exception 'ไม่พบอู่หรือไม่มีสิทธิ์' using errcode = '42501'; end if;

  shop := jsonb_build_object(
    'name', gr.name, 'phone', gr.phone, 'address', gr.address,
    'owners',       coalesce((select jsonb_agg(display_name order by display_name) from auprom_mt_demo.staff where garage_id = g and active and 'owner' = any (roles)), '[]'),
    'managers',     coalesce((select jsonb_agg(display_name order by display_name) from auprom_mt_demo.staff where garage_id = g and active and 'manager' = any (roles)), '[]'),
    'creators',     coalesce((select jsonb_agg(display_name order by display_name) from auprom_mt_demo.staff where garage_id = g and active and 'creator' = any (roles)), '[]'),
    'accountants',  coalesce((select jsonb_agg(display_name order by display_name) from auprom_mt_demo.staff where garage_id = g and active and 'accountant' = any (roles)), '[]'),
    'advisors',     coalesce((select jsonb_agg(display_name order by display_name) from auprom_mt_demo.staff where garage_id = g and active and 'advisor' = any (roles)), '[]'),
    'qcInspectors', coalesce((select jsonb_agg(display_name order by display_name) from auprom_mt_demo.staff where garage_id = g and active and 'qc_inspector' = any (roles)), '[]'),
    'mechanics',    coalesce((select jsonb_agg(display_name order by display_name) from auprom_mt_demo.staff where garage_id = g and active and 'mechanic' = any (roles)), '[]'),
    'contractors',  coalesce((select jsonb_agg(display_name order by display_name) from auprom_mt_demo.staff where garage_id = g and active and 'contractor' = any (roles)), '[]'),
    'insurers', coalesce((select jsonb_agg(name order by position, name) from auprom_mt_demo.insurers where garage_id = g and active), '[]'),
    'brands',   coalesce((select jsonb_agg(name order by position, name) from auprom_mt_demo.car_brands where garage_id = g), '[]'),
    'parts',    coalesce((select jsonb_agg(name order by position, name) from auprom_mt_demo.part_catalog where garage_id = g), '[]'));
  shop := shop || coalesce((select jsonb_build_object('repairQc', to_jsonb(gs.repair_qc), 'preQc', to_jsonb(gs.pre_qc))
                                  || case when gs.doc_settings <> '{}'::jsonb or coalesce(br.print_label, '') <> ''
                                          then jsonb_build_object('docs', gs.doc_settings || case when coalesce(br.print_label, '') <> ''
                                                                                             then jsonb_build_object('branch', br.print_label) else '{}'::jsonb end)
                                          else '{}'::jsonb end
                           from auprom_mt_demo.garage_settings gs
                           left join auprom_mt_demo.branches br on br.garage_id = gs.garage_id and br.is_main
                           where gs.garage_id = g), '{}'::jsonb);
  shop := shop || coalesce((select jsonb_build_object('alertLeadDays', alert_lead_days, 'alertLeadMinutes', alert_lead_days, 'browserNotify', browser_notify,
                                    'showQcBell', show_qc_bell, 'dismissedAlerts', to_jsonb(dismissed_alerts))
                           from auprom_mt_demo.notification_settings where garage_id = g and user_id is null limit 1), '{}'::jsonb);
  -- สต็อก: RLS ซ่อนเองถ้าไม่มีสิทธิ์อ่าน (ได้ [] )
  shop := shop || jsonb_build_object(
    'stockItems', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(legacy_id, item_id::text), 'name', name, 'sku', sku, 'unit', unit,
                              'qty', qty, 'minQty', min_qty, 'cost', cost, 'location', location) order by position, created_at, legacy_id, item_id)
                            from auprom_mt_demo.stock_items where garage_id = g), '[]'),
    'stockMoves', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(m.legacy_id, m.move_id::text), 'itemId', coalesce(i.legacy_id, i.item_id::text),
                              'kind', m.kind, 'qty', m.qty, 'unitCost', m.unit_cost,
                              'jobId', coalesce(jb.legacy_id, m.job_id::text, nullif(m.legacy_job_id, ''), ''),
                              'plate', m.plate, 'note', m.note, 'at', auprom_mt_demo._iso(m.at)) order by m.at, m.legacy_id, m.move_id)
                            from auprom_mt_demo.stock_moves m
                            join auprom_mt_demo.stock_items i on i.garage_id = m.garage_id and i.item_id = m.item_id
                            left join auprom_mt_demo.jobs jb on jb.garage_id = m.garage_id and jb.job_id = m.job_id
                            where m.garage_id = g), '[]'));

  out := jsonb_build_object('v', 1, 'ownerKey', coalesce(gr.legacy_owner_key, 'garage:' || g::text), 'shop', shop, 'savedAt', auprom_mt_demo._iso(gr.updated_at));
  out := out || jsonb_build_object('customers', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(legacy_id, customer_id::text), 'name', name,
      'phone', phone, 'lineId', line_id, 'email', email, 'address', address, 'taxId', tax_id, 'notes', notes, 'createdAt', auprom_mt_demo._iso(created_at))
      order by created_at, legacy_id, customer_id) from auprom_mt_demo.customers where garage_id = g), '[]'));
  out := out || jsonb_build_object('blacklist', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(legacy_id, entry_id::text), 'name', name,
      'phone', phone, 'plate', plate, 'notes', notes, 'createdAt', auprom_mt_demo._iso(created_at)) order by created_at, legacy_id, entry_id)
      from auprom_mt_demo.blacklist_entries where garage_id = g), '[]'));
  out := out || jsonb_build_object('jobs', coalesce((select jsonb_agg(auprom_mt_demo._export_job(jb) order by jb.created_at, jb.legacy_id, jb.job_id)
      from auprom_mt_demo.jobs jb where jb.garage_id = g), '[]'));
  return out;
end $$;

create or replace function auprom_mt_demo._export_claim(c auprom_mt_demo.claims) returns jsonb
language sql stable security invoker set search_path = pg_catalog, auprom_mt_demo as $$
  select c.emcs || jsonb_build_object(
      'id', coalesce(c.legacy_id, c.claim_id::text), 'title', c.title, 'claimNumber', c.claim_no, 'insuranceCompany', c.insurance_company,
      'source', c.source, 'paymentStatus', c.payment_status, 'damageLevel', c.damage_level,
      'costParts', c.cost_parts, 'costLabor', c.cost_labor, 'costOther', c.cost_other, 'costOtherNote', c.cost_other_note,
      'quotedPrice', c.quoted_price, 'discount', c.discount, 'paidAmount', c.paid_amount,
      'paymentDueAt', c.payment_due_at, 'paidAt', c.paid_at, 'approvedAt', c.approved_at, 'notes', c.notes,
      'damages', c.parts, 'comments', c.comments,
      'lines', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(l.legacy_id, l.line_id::text), 'kind', l.kind, 'no', l.line_no, 'partNo', l.part_no,
                 'item', l.item, 'qty', l.qty, 'fullPrice', l.full_price, 'quotedGrade', l.quoted_grade, 'quoted', l.quoted, 'approvedGrade', l.approved_grade,
                 'approved', l.approved, 'discountPct', l.discount_pct, 'supplier', l.supplier, 'round', l.round, 'status', l.status) order by l.position, l.line_no, l.line_id)
               from auprom_mt_demo.claim_lines l where l.garage_id = c.garage_id and l.claim_id = c.claim_id), '[]'),
      'charges',    coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(n.legacy_id, n.note_id::text), 'label', n.label, 'amount', n.amount, 'collectedAt', n.collected_at) order by n.position)
                     from auprom_mt_demo.job_money_notes n where n.garage_id = c.garage_id and n.claim_id = c.claim_id and n.category = 'charge'), '[]'),
      'extras',     coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(n.legacy_id, n.note_id::text), 'label', n.label, 'amount', n.amount, 'collectedAt', n.collected_at) order by n.position)
                     from auprom_mt_demo.job_money_notes n where n.garage_id = c.garage_id and n.claim_id = c.claim_id and n.category = 'extra'), '[]'),
      'oldDamages', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(n.legacy_id, n.note_id::text), 'label', n.label, 'amount', n.amount, 'collectedAt', n.collected_at) order by n.position)
                     from auprom_mt_demo.job_money_notes n where n.garage_id = c.garage_id and n.claim_id = c.claim_id and n.category = 'old_damage'), '[]'),
      'album', coalesce((select jsonb_agg(p.ref order by p.position) from auprom_mt_demo.job_photos p
                         where p.garage_id = c.garage_id and p.claim_id = c.claim_id and p.album = 'claim'), '[]'))
$$;

create or replace function auprom_mt_demo._export_job(jb auprom_mt_demo.jobs) returns jsonb
language sql stable security invoker set search_path = pg_catalog, auprom_mt_demo as $$
  select
    jsonb_build_object(
      'id', coalesce(jb.legacy_id, jb.job_id::text), 'jobNumber', jb.job_no, 'plate', jb.plate,
      'brand', coalesce(v.brand, ''), 'model', coalesce(v.model, ''), 'year', coalesce(v.year, ''), 'color', coalesce(v.color, ''),
      'mileage', jb.mileage, 'customerId', coalesce(cu.legacy_id, cu.customer_id::text, ''),
      'jobType', jb.job_type, 'insuranceCompany', jb.insurance_company, 'claimNumber', jb.claim_number, 'status', jb.status,
      'receivedAt', auprom_mt_demo._iso(jb.received_at), 'appointmentAt', jb.appointment_at, 'promisedAt', jb.promised_at, 'deliveredAt', jb.delivered_at,
      'advisor', jb.advisor_name, 'mechanic', jb.mechanic_name, 'notes', jb.notes,
      'qcStatus', jb.qc_status, 'qcBy', jb.qc_by, 'qcAt', jb.qc_at, 'qcNotes', jb.qc_notes, 'qcEnteredAt', jb.qc_entered_at)
    || jsonb_build_object(
      'costParts', jb.cost_parts, 'costLabor', jb.cost_labor, 'costOther', jb.cost_other, 'costOtherNote', jb.cost_other_note,
      'quotedPrice', jb.quoted_price, 'discount', jb.discount, 'paidAmount', jb.paid_amount, 'approvedAmount', jb.approved_amount,
      'paidAt', jb.paid_at, 'approvedAt', jb.approved_at, 'moneyPayStatus', jb.money_pay_status, 'moneyNote', jb.money_note,
      'createdAt', auprom_mt_demo._iso(jb.created_at), 'updatedAt', auprom_mt_demo._iso(jb.updated_at))
    || case when coalesce(v.vin, '') <> '' then jsonb_build_object('vin', v.vin) else '{}'::jsonb end
    || case when coalesce(v.variant, '') <> '' then jsonb_build_object('variant', v.variant) else '{}'::jsonb end
    || case when jb.intake <> '{}'::jsonb then jsonb_build_object('intake', jb.intake) else '{}'::jsonb end
    || case when jb.created_by is not null then jsonb_build_object('createdBy', jb.created_by) else '{}'::jsonb end
    || case when jb.updated_by is not null then jsonb_build_object('updatedBy', jb.updated_by) else '{}'::jsonb end
    || jb.extra
    || jsonb_build_object(
      'workLines', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(w.legacy_id, w.line_id::text), 'text', w.text) order by w.position)
                             from auprom_mt_demo.job_work_lines w where w.garage_id = jb.garage_id and w.job_id = jb.job_id), '[]'),
      'damages', coalesce((select jsonb_agg(
                             jsonb_build_object('id', coalesce(d.legacy_id, d.damage_id::text), 'area', d.area, 'areaCustom', d.area_custom,
                               'description', d.description, 'supplyShop', d.supply_shop, 'supplyInsurance', d.supply_insurance, 'partCost', d.part_cost,
                               'photos', coalesce((select jsonb_agg(p.ref order by p.position) from auprom_mt_demo.job_photos p
                                                   where p.garage_id = d.garage_id and p.damage_id = d.damage_id and p.album = 'damage'), '[]'))
                             || case when d.severity is not null then jsonb_build_object('severity', d.severity) else '{}'::jsonb end
                             || case when d.bill_kind <> '' then jsonb_build_object('billKind', d.bill_kind) else '{}'::jsonb end
                             || case when d.claim_id is not null then jsonb_build_object('claimId',
                                  (select coalesce(c.legacy_id, c.claim_id::text) from auprom_mt_demo.claims c where c.garage_id = d.garage_id and c.claim_id = d.claim_id)) else '{}'::jsonb end
                             order by d.position)
                           from auprom_mt_demo.job_damages d where d.garage_id = jb.garage_id and d.job_id = jb.job_id), '[]'),
      'album',      coalesce((select jsonb_agg(p.ref order by p.position) from auprom_mt_demo.job_photos p where p.garage_id = jb.garage_id and p.job_id = jb.job_id and p.album = 'intake'), '[]'),
      'afterAlbum', coalesce((select jsonb_agg(p.ref order by p.position) from auprom_mt_demo.job_photos p where p.garage_id = jb.garage_id and p.job_id = jb.job_id and p.album = 'after'), '[]'),
      'partsAlbum', coalesce((select jsonb_agg(p.ref order by p.position) from auprom_mt_demo.job_photos p where p.garage_id = jb.garage_id and p.job_id = jb.job_id and p.album = 'parts'), '[]'),
      'claims', coalesce((select jsonb_agg(auprom_mt_demo._export_claim(c) order by c.position, c.legacy_id, c.claim_id)
                          from auprom_mt_demo.claims c where c.garage_id = jb.garage_id and c.job_id = jb.job_id), '[]'),
      'docs', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(dc.legacy_id, dc.document_id::text), 'kind', dc.kind, 'name', dc.name,
                          'mime', dc.mime, 'dataUrl', dc.ref, 'createdAt', auprom_mt_demo._iso(dc.created_at)) order by dc.created_at, dc.legacy_id, dc.document_id)
                        from auprom_mt_demo.job_documents dc where dc.garage_id = jb.garage_id and dc.job_id = jb.job_id), '[]'),
      'qcItems', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(q.legacy_id, q.item_id::text), 'label', q.label, 'result', q.result, 'note', q.note) order by q.position)
                           from auprom_mt_demo.job_qc_items q where q.garage_id = jb.garage_id and q.job_id = jb.job_id and q.phase = 'repair'), '[]'),
      'preQcItems', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(q.legacy_id, q.item_id::text), 'label', q.label, 'result', q.result, 'note', q.note) order by q.position)
                           from auprom_mt_demo.job_qc_items q where q.garage_id = jb.garage_id and q.job_id = jb.job_id and q.phase = 'pre'), '[]'),
      'laborLines', coalesce((select jsonb_agg(jsonb_build_object('dept', l.dept, 'amount', l.amount, 'days', l.days, 'names', to_jsonb(l.names)) order by l.position)
                           from auprom_mt_demo.job_labor_lines l where l.garage_id = jb.garage_id and l.job_id = jb.job_id), '[]'),
      'partLines', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(pl.legacy_id, ''), 'name', pl.name, 'approved', pl.approved, 'bought', pl.bought)
                               || case when pl.kind <> '' then jsonb_build_object('kind', pl.kind) else '{}'::jsonb end order by pl.position)
                           from auprom_mt_demo.job_part_lines pl where pl.garage_id = jb.garage_id and pl.job_id = jb.job_id and pl.list = 'part'), '[]'),
      'installments', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(i.legacy_id, i.installment_id::text), 'amount', i.amount, 'dueAt', i.due_at, 'paidAt', i.paid_at, 'note', i.note) order by i.position)
                           from auprom_mt_demo.job_installments i where i.garage_id = jb.garage_id and i.job_id = jb.job_id), '[]'),
      'charges', coalesce((select jsonb_agg(jsonb_build_object('id', coalesce(n.legacy_id, n.note_id::text), 'label', n.label, 'amount', n.amount, 'collectedAt', n.collected_at) order by n.position)
                           from auprom_mt_demo.job_money_notes n where n.garage_id = jb.garage_id and n.job_id = jb.job_id and n.claim_id is null and n.category = 'charge'), '[]'))
    || coalesce((select jsonb_build_object('cashLines', jsonb_agg(jsonb_build_object('id', coalesce(pl.legacy_id, ''), 'name', pl.name, 'approved', pl.approved, 'bought', pl.bought)
                               || case when pl.kind <> '' then jsonb_build_object('kind', pl.kind) else '{}'::jsonb end order by pl.position))
                 from auprom_mt_demo.job_part_lines pl where pl.garage_id = jb.garage_id and pl.job_id = jb.job_id and pl.list = 'cash' having count(*) > 0), '{}'::jsonb)
    -- เอกสารพิมพ์: ใบแจ้งหนี้ / ใบเสนอราคา (ใบรับรถ-ใบ Job อยู่ใน intake แล้ว)
    || coalesce((select jsonb_strip_nulls(jsonb_build_object(
                   'invoiceDocs', jsonb_object_agg(pd.doc_key, pd.data - 'duplicateDocNo') filter (where pd.doc_type = 'invoice' and pd.data - 'title' <> '{}'::jsonb),
                   'invoiceSkip', jsonb_agg(pd.doc_key) filter (where pd.doc_type = 'invoice' and pd.hidden),
                   'extraInvoices', jsonb_agg(jsonb_build_object('id', substr(pd.doc_key, 7), 'title', pd.title) order by pd.created_at, pd.print_doc_id) filter (where pd.doc_type = 'invoice' and pd.doc_key like 'extra:%'),
                   'quote', (array_agg(pd.data - 'duplicateDocNo') filter (where pd.doc_type = 'quote' and pd.doc_key = 'main' and pd.data <> '{}'::jsonb))[1],
                   'quoteHidden', bool_or(pd.hidden) filter (where pd.doc_type = 'quote' and pd.doc_key = 'main' and pd.hidden),
                   'extraQuotes', jsonb_agg(jsonb_build_object('id', pd.doc_key, 'title', pd.title) order by pd.created_at, pd.print_doc_id) filter (where pd.doc_type = 'quote' and pd.doc_key <> 'main'),
                   'quotes', jsonb_object_agg(pd.doc_key, pd.data - 'duplicateDocNo') filter (where pd.doc_type = 'quote' and pd.doc_key <> 'main' and pd.data - 'title' <> '{}'::jsonb)))
                 from auprom_mt_demo.job_print_docs pd where pd.garage_id = jb.garage_id and pd.job_id = jb.job_id), '{}'::jsonb)
  from (select 1) one
  left join auprom_mt_demo.vehicles v on v.garage_id = jb.garage_id and v.vehicle_id = jb.vehicle_id
  left join auprom_mt_demo.customers cu on cu.garage_id = jb.garage_id and cu.customer_id = jb.customer_id
$$;

-- บันทึกทั้งอู่จากแอป (อู่ที่เลือกอยู่) คืน savedAt ใหม่
create or replace function auprom_mt_demo.app_save_garage(p_doc jsonb, p_expected_saved_at text default null) returns text
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
#variable_conflict use_column
declare
  g uuid := auprom_mt_demo.active_garage_id();
  b uuid;
  can_stock boolean; can_admin boolean;
  shop jsonb;
  t text; n int; pass int;
  stamp timestamptz;
  tables text[] := array['job_print_docs','job_documents','job_photos','job_money_notes','job_installments','job_qc_items','job_part_lines',
                         'job_labor_lines','job_damages','claim_lines','claims','job_work_lines','job_assignments','jobs','vehicles','customers',
                         'blacklist_entries','insurers','car_brands','part_catalog'];
begin
  if g is null then raise exception 'ยังไม่ได้เลือกอู่' using errcode = '42501'; end if;
  select branch_id into b from auprom_mt_demo.branches where garage_id = g and is_main;
  -- ต้องเป็นบทบาทที่เห็นใบงานทั้งอู่ (ช่าง/ผู้รับเหมาเห็นเฉพาะงานตัวเอง ถ้าบันทึกทั้งก้อนจะลบงานอื่น จึงห้าม ; viewer อ่านอย่างเดียว)
  if b is null or not (auprom_mt_demo.has_access(g, b, '{owner,manager,creator,accountant,advisor,qc_inspector}'::text[]) or auprom_mt_demo._platform_restoring(g)) then
    raise exception 'ไม่มีสิทธิ์บันทึกข้อมูลอู่นี้' using errcode = '42501';
  end if;
  if jsonb_typeof(p_doc) is distinct from 'object' or jsonb_typeof(p_doc -> 'shop') is distinct from 'object' then
    raise exception 'ข้อมูลไม่ถูกต้อง (ต้องมี shop)';
  end if;
  select updated_at into stamp from auprom_mt_demo.garages where garage_id = g for update;
  if coalesce(p_expected_saved_at, '') <> '' and p_expected_saved_at <> auprom_mt_demo._iso(stamp) then
    raise exception 'ข้อมูลถูกแก้จากอีกเครื่องแล้ว โหลดใหม่ก่อนบันทึก' using errcode = '40001';
  end if;
  can_stock := auprom_mt_demo.has_access(g, b, '{owner,manager,advisor}'::text[]) or auprom_mt_demo._platform_restoring(g);
  can_admin := auprom_mt_demo.has_access(g, b, '{owner,manager,creator}'::text[]) or auprom_mt_demo._platform_restoring(g);
  if not can_admin then
    -- ไม่ใช่ admin: ตั้งค่าอู่ / รายชื่อพนักงาน / รายการอ้างอิง คงค่าเดิม
    p_doc := jsonb_set(p_doc, '{shop}', auprom_mt_demo.app_export_garage(g) -> 'shop');
  end if;
  shop := p_doc -> 'shop';

  perform set_config('auprom_mt_demo.importing', 'on', true);
  create temp table if not exists _save_jobmap (legacy_id text primary key, job_id uuid) on commit drop;
  create temp table if not exists _save_pay on commit drop as select * from auprom_mt_demo.payments with no data;
  truncate _save_jobmap, _save_pay;
  insert into _save_jobmap select legacy_id, job_id from auprom_mt_demo.jobs where garage_id = g and legacy_id is not null on conflict do nothing;
  insert into _save_pay select * from auprom_mt_demo.payments where garage_id = g;
  delete from auprom_mt_demo.payments where garage_id = g;
  create temp table if not exists _save_links (kind text, pk uuid, job_id uuid) on commit drop;
  truncate _save_links;
  insert into _save_links select 'history', entry_id, job_id from auprom_mt_demo.job_history where garage_id = g and job_id is not null;
  insert into _save_links select 'move', move_id, job_id from auprom_mt_demo.stock_moves where garage_id = g and job_id is not null;

  if can_stock then tables := tables || array['stock_moves','stock_items']; end if;
  delete from auprom_mt_demo.garage_settings where garage_id = g;
  delete from auprom_mt_demo.notification_settings where garage_id = g and user_id is null;
  for pass in 1..4 loop
    n := 0;
    foreach t in array tables loop
      begin
        execute format('delete from auprom_mt_demo.%I where garage_id = $1', t) using g;
      exception when foreign_key_violation then n := n + 1;
      end;
    end loop;
    exit when n = 0;
  end loop;
  if n > 0 then raise exception 'app_save_garage: ลบข้อมูลเดิมไม่หมด'; end if;
  update auprom_mt_demo.staff set roles = '{}' where garage_id = g and roles <> '{}';
  if can_admin then
    update auprom_mt_demo.garages set name = coalesce(nullif(btrim(auprom_mt_demo._t(shop, 'name')), ''), name), phone = auprom_mt_demo._t(shop, 'phone'),
           address = auprom_mt_demo._t(shop, 'address'), tax_id = auprom_mt_demo._t(shop -> 'docs', 'taxId')
     where garage_id = g;
    update auprom_mt_demo.branches set print_label = auprom_mt_demo._t(shop -> 'docs', 'branch') where garage_id = g and branch_id = b;
  end if;

  perform auprom_mt_demo._import_into(g, b, p_doc, '{}'::jsonb, can_stock);

  -- คืน job_id เดิม (FK ลูกทั้งหมด on update cascade) แล้วผูกประวัติ/สต็อก/การเงินกลับ
  update auprom_mt_demo.stock_moves set job_id = null where garage_id = g and job_id is not null;
  update auprom_mt_demo.jobs j set job_id = m.job_id from _save_jobmap m
   where j.garage_id = g and j.legacy_id = m.legacy_id and j.job_id <> m.job_id
     and not exists (select 1 from auprom_mt_demo.jobs x where x.garage_id = g and x.job_id = m.job_id);
  update auprom_mt_demo.job_history h set job_id = l.job_id from _save_links l
   where l.kind = 'history' and h.garage_id = g and h.entry_id = l.pk
     and exists (select 1 from auprom_mt_demo.jobs x where x.garage_id = g and x.job_id = l.job_id);
  update auprom_mt_demo.stock_moves s set job_id = l.job_id from _save_links l
   where l.kind = 'move' and s.garage_id = g and s.move_id = l.pk and s.job_id is null
     and exists (select 1 from auprom_mt_demo.jobs x where x.garage_id = g and x.job_id = l.job_id);
  update auprom_mt_demo.stock_moves s set job_id = x.job_id from auprom_mt_demo.jobs x
   where s.garage_id = g and s.job_id is null and s.legacy_job_id <> '' and x.garage_id = g and x.legacy_id = s.legacy_job_id;
  if exists (select 1 from _save_pay p where p.job_id is not null
             and not exists (select 1 from auprom_mt_demo.jobs x where x.garage_id = g and x.job_id = p.job_id and x.branch_id = p.branch_id)) then
    raise exception 'ใบงานที่มีการรับเงินแล้วลบไม่ได้' using errcode = '23503';
  end if;
  update _save_pay p set claim_id = null where p.claim_id is not null
   and not exists (select 1 from auprom_mt_demo.claims c where c.garage_id = g and c.claim_id = p.claim_id);
  insert into auprom_mt_demo.payments select * from _save_pay;

  update auprom_mt_demo.garages set updated_at = clock_timestamp() where garage_id = g returning updated_at into stamp;
  perform set_config('auprom_mt_demo.importing', '', true);
  return auprom_mt_demo._iso(stamp);
end $$;

-- บันทึกใบงานทีละใบ (ทุกบทบาทยกเว้น viewer) — ไม่แตะใบงานอื่น ตั้งค่าอู่ ลูกค้า หรือสต็อก
-- ใบงานเดิม: ต้อง "เห็น" ใบนั้นอยู่ (ช่าง/ผู้รับเหมา = ใบที่มอบหมายให้ตัวเอง) ; ใบใหม่: เฉพาะบทบาทที่บันทึกทั้งอู่ได้ (สาขาหลัก)
-- คืน savedAt ใหม่ของอู่
create or replace function auprom_mt_demo.app_save_job(p_job jsonb) returns text
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
#variable_conflict use_column
declare
  g uuid := auprom_mt_demo.active_garage_id();
  me uuid := auprom_mt_demo.current_user_id();
  lid text;
  jid uuid; b uuid; nid uuid;
  crew boolean;
  stamp timestamptz;
begin
  if g is null then raise exception 'ยังไม่ได้เลือกอู่' using errcode = '42501'; end if;
  if jsonb_typeof(p_job) is distinct from 'object' then raise exception 'ข้อมูลใบงานไม่ถูกต้อง'; end if;
  lid := btrim(coalesce(p_job ->> 'id', ''));
  if lid = '' then raise exception 'ใบงานต้องมี id'; end if;
  perform 1 from auprom_mt_demo.garages where garage_id = g and status = 'active' for update;
  if not found then raise exception 'ไม่มีสิทธิ์บันทึกข้อมูลอู่นี้' using errcode = '42501'; end if;

  select job_id, branch_id into jid, b from auprom_mt_demo.jobs where garage_id = g and legacy_id = lid for update;
  if jid is null then
    select branch_id into b from auprom_mt_demo.branches where garage_id = g and is_main;
    if b is null or not auprom_mt_demo.has_access(g, b, '{owner,manager,creator,accountant,advisor,qc_inspector}'::text[]) then
      raise exception 'ไม่มีสิทธิ์สร้างใบงานใหม่' using errcode = '42501';
    end if;
    crew := false;
  else
    if not auprom_mt_demo.has_job_read(g, b, jid)
       or not auprom_mt_demo.has_access(g, b, '{owner,manager,creator,accountant,advisor,qc_inspector,mechanic,contractor}'::text[]) then
      raise exception 'ไม่มีสิทธิ์บันทึกใบงานนี้' using errcode = '42501';
    end if;
    crew := not auprom_mt_demo.has_access(g, b, '{owner,manager,creator,accountant,advisor,qc_inspector}'::text[]);
  end if;

  perform set_config('auprom_mt_demo.importing', 'on', true);
  create temp table if not exists _job_pay on commit drop as select * from auprom_mt_demo.payments with no data;
  create temp table if not exists _job_claims (claim_id uuid, legacy_id text) on commit drop;
  create temp table if not exists _job_links (kind text, pk uuid) on commit drop;
  create temp table if not exists _job_crew (staff_id uuid, duty text) on commit drop;
  truncate _job_pay, _job_claims, _job_links, _job_crew;
  if jid is not null then
    insert into _job_pay select * from auprom_mt_demo.payments where garage_id = g and job_id = jid;
    insert into _job_claims select claim_id, legacy_id from auprom_mt_demo.claims where garage_id = g and job_id = jid;
    insert into _job_links select 'history', entry_id from auprom_mt_demo.job_history where garage_id = g and job_id = jid;
    insert into _job_links select 'move', move_id from auprom_mt_demo.stock_moves where garage_id = g and job_id = jid;
    -- ช่าง/ผู้รับเหมา: คงการมอบหมายของตัวเองไว้ (บันทึกแล้วยังเห็นใบงานนี้)
    if crew then
      insert into _job_crew select a.staff_id, a.duty from auprom_mt_demo.job_assignments a
        join auprom_mt_demo.staff s on s.garage_id = a.garage_id and s.staff_id = a.staff_id
        where a.garage_id = g and a.job_id = jid and s.user_id = me;
    end if;
    delete from auprom_mt_demo.payments where garage_id = g and job_id = jid;
    delete from auprom_mt_demo.jobs where garage_id = g and job_id = jid;   -- ลูกทั้งหมด on delete cascade ; ประวัติ/สต็อก set null
  end if;

  perform auprom_mt_demo._import_into(g, b, jsonb_build_object('jobs', jsonb_build_array(p_job)), '{"jobsOnly": true}'::jsonb, false);

  select job_id into nid from auprom_mt_demo.jobs where garage_id = g and legacy_id = lid;
  if nid is null then raise exception 'บันทึกใบงานไม่สำเร็จ'; end if;
  if jid is not null and nid <> jid then
    update auprom_mt_demo.jobs set job_id = jid where garage_id = g and job_id = nid;   -- ลูกตามด้วย on update cascade
    nid := jid;
  end if;
  if jid is not null then
    insert into auprom_mt_demo.job_assignments (garage_id, branch_id, job_id, staff_id, duty)
      select g, b, nid, c.staff_id, c.duty from _job_crew c on conflict do nothing;
    update auprom_mt_demo.job_history h set job_id = nid from _job_links l
      where l.kind = 'history' and h.garage_id = g and h.entry_id = l.pk;
    update auprom_mt_demo.stock_moves s set job_id = nid from _job_links l
      where l.kind = 'move' and s.garage_id = g and s.move_id = l.pk;
    -- เงินที่รับแล้วผูกกลับใบงานเดิม ; เคลมจับคู่ด้วย legacy id (เคลมที่ถูกลบ → ไม่ผูกเคลม)
    update _job_pay p set claim_id = (select c.claim_id from auprom_mt_demo.claims c join _job_claims o on o.legacy_id = c.legacy_id
                                       where o.claim_id = p.claim_id and c.garage_id = g and c.job_id = nid limit 1)
      where p.claim_id is not null;
    insert into auprom_mt_demo.payments select * from _job_pay;
  end if;

  update auprom_mt_demo.garages set updated_at = clock_timestamp() where garage_id = g returning updated_at into stamp;
  perform set_config('auprom_mt_demo.importing', '', true);
  return auprom_mt_demo._iso(stamp);
end $$;

-- เจ้าของอู่เพิ่ม/แก้สิทธิ์พนักงานด้วยอีเมล (อู่ที่เลือกอยู่) — ตั้งเจ้าของเพิ่มไม่ได้ (ผู้ดูแลแพลตฟอร์มทำ)
create or replace function auprom_mt_demo.app_set_member(p_email text, p_role text, p_branch uuid default null, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo.active_garage_id(); uid uuid; e text := lower(btrim(coalesce(p_email, ''))); mid uuid;
begin
  if g is null then raise exception 'ยังไม่ได้เลือกอู่' using errcode = '42501'; end if;
  if not auprom_mt_demo.has_access(g, null, '{owner}'::text[]) then
    raise exception 'เฉพาะเจ้าของอู่เท่านั้นที่จัดการพนักงานได้' using errcode = '42501';
  end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'อีเมลไม่ถูกต้อง'; end if;
  if p_role = 'owner' or p_role not in ('manager','creator','accountant','advisor','qc_inspector','mechanic','contractor','viewer') then
    raise exception 'บทบาทไม่ถูกต้อง (ตั้งเจ้าของเพิ่มต้องให้ผู้ดูแลระบบทำ)';
  end if;
  if p_branch is not null and not exists (select 1 from auprom_mt_demo.branches where garage_id = g and branch_id = p_branch) then
    raise exception 'ไม่พบสาขา';
  end if;
  insert into auprom_mt_demo.app_users (email) values (e) on conflict (email) do update set email = excluded.email returning user_id into uid;
  if exists (select 1 from auprom_mt_demo.memberships where garage_id = g and user_id = uid and role = 'owner') then
    raise exception 'บัญชีนี้เป็นเจ้าของอู่ แก้สิทธิ์ที่นี่ไม่ได้';
  end if;
  select membership_id into mid from auprom_mt_demo.memberships where garage_id = g and user_id = uid limit 1;
  if mid is null then
    insert into auprom_mt_demo.memberships (garage_id, user_id, role, branch_id, active, invited_by)
    values (g, uid, p_role, p_branch, p_active, auprom_mt_demo.current_user_id()) returning membership_id into mid;
  else
    update auprom_mt_demo.memberships set role = p_role, branch_id = p_branch, active = p_active where garage_id = g and membership_id = mid;
  end if;
  return mid;
end $$;

-- จำนวนรูปสูงสุดต่อใบงานของอู่ที่เลือก: สมาชิกทุกบทบาทอ่านได้ (ใช้แสดงคำเตือน/บังคับฝั่งเซิร์ฟเวอร์) ; แก้ได้เฉพาะเจ้าของอู่
create or replace function auprom_mt_demo.app_photo_limits() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo.active_garage_id(); r record;
begin
  if g is null then raise exception 'ยังไม่ได้เลือกอู่' using errcode = '42501'; end if;
  if not auprom_mt_demo.has_access(g, null, array['owner','manager','creator','accountant','advisor','qc_inspector','mechanic','contractor','viewer']) then
    raise exception 'ไม่มีสิทธิ์ในอู่นี้' using errcode = '42501';
  end if;
  select photo_limit_doc, photo_limit_damage into r from auprom_mt_demo.garages where garage_id = g;
  return jsonb_build_object('doc', r.photo_limit_doc, 'damage', r.photo_limit_damage,
                            'canEdit', auprom_mt_demo.has_access(g, null, '{owner}'::text[]));
end $$;

create or replace function auprom_mt_demo.app_set_photo_limits(p_doc integer, p_damage integer) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo.active_garage_id();
begin
  if g is null then raise exception 'ยังไม่ได้เลือกอู่' using errcode = '42501'; end if;
  if not auprom_mt_demo.has_access(g, null, '{owner}'::text[]) then
    raise exception 'เฉพาะเจ้าของอู่เท่านั้นที่ตั้งจำนวนรูปสูงสุดได้' using errcode = '42501';
  end if;
  if p_doc is null or p_damage is null or p_doc not between 1 and 500 or p_damage not between 1 and 500 then
    raise exception 'จำนวนรูปต้องเป็นเลข 1–500';
  end if;
  update auprom_mt_demo.garages set photo_limit_doc = p_doc, photo_limit_damage = p_damage where garage_id = g;
  return jsonb_build_object('doc', p_doc, 'damage', p_damage, 'canEdit', true);
end $$;

-- ───────── บัญชี: ฟังก์ชัน (ทุกตัวตรวจสมาชิก/บทบาทของอู่ที่เลือก) ─────────
-- อ่าน: owner manager creator accountant advisor viewer   ออกเอกสาร/รับเงิน/ภาษีซื้อ/ลายเซ็น: owner manager creator accountant advisor
-- ตั้งค่าภาษี: owner เท่านั้น   ช่าง/ผู้รับเหมา/ผู้ตรวจ QC: ไม่เห็นข้อมูลเงิน
create or replace function auprom_mt_demo._acct_guard(p_level text) returns uuid
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo.active_garage_id(); roles text[];
begin
  if g is null then raise exception 'ยังไม่ได้เลือกอู่' using errcode = '42501'; end if;
  roles := case p_level when 'read' then '{owner,manager,creator,accountant,advisor,viewer}'::text[]
                        when 'issue' then '{owner,manager,creator,accountant,advisor}'::text[]
                        when 'owner' then '{owner}'::text[] end;
  if roles is null or not auprom_mt_demo.has_access(g, null, roles) then
    raise exception '%', case when p_level = 'owner' then 'เฉพาะเจ้าของอู่เท่านั้นที่แก้ตั้งค่าภาษีได้' else 'ไม่มีสิทธิ์ใช้งานบัญชีของอู่นี้' end
      using errcode = '42501';
  end if;
  return g;
end $$;

-- วันที่ออกเอกสาร = วันนี้ตามเวลาไทย (ทดสอบบนเครื่อง: superuser ตั้ง auprom_mt_demo.acct_today ได้ ; ผู้ใช้เว็บตั้งไม่ได้)
create or replace function auprom_mt_demo._acct_today() returns date
language plpgsql stable set search_path = pg_catalog as $$
declare v text := coalesce(current_setting('auprom_mt_demo.acct_today', true), '');
begin
  if v <> '' and exists (select 1 from pg_roles where rolname = session_user and rolsuper) then return v::date; end if;
  return (now() at time zone 'Asia/Bangkok')::date;
end $$;

create or replace function auprom_mt_demo._acct_sha(j jsonb) returns text
language sql immutable set search_path = pg_catalog as $$
  select encode(sha256(convert_to(j::text, 'UTF8')), 'hex')
$$;

-- เลขประจำตัวผู้เสียภาษี 13 หลัก + หลักตรวจสอบ (mod 11)
create or replace function auprom_mt_demo._acct_tax_id_ok(t text) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
declare s int := 0; i int;
begin
  if t is null or t !~ '^[0-9]{13}$' then return false; end if;
  for i in 1..12 loop s := s + substr(t, i, 1)::int * (14 - i); end loop;
  return ((11 - s % 11) % 10) = substr(t, 13, 1)::int;
end $$;

create or replace function auprom_mt_demo._acct_check_tax_id(t text, who text) returns text
language plpgsql immutable set search_path = pg_catalog as $$
declare v text := regexp_replace(coalesce(t, ''), '[\s-]', '', 'g');
begin
  if v = '' then return ''; end if;
  if not auprom_mt_demo._acct_tax_id_ok(v) then raise exception 'เลขประจำตัวผู้เสียภาษีของ% ไม่ถูกต้อง (ต้องเป็นตัวเลข 13 หลักและหลักตรวจสอบถูกต้อง)', who; end if;
  return v;
end $$;

create or replace function auprom_mt_demo._acct_default_formats() returns jsonb
language sql immutable set search_path = pg_catalog as $$
  select '{"yearStyle":"ce","width":4,
           "quotation":{"prefix":"QT","period":"month"},"invoice":{"prefix":"IV","period":"month"},
           "tax_invoice_abb":{"prefix":"AB","period":"month"},"tax_invoice":{"prefix":"TX","period":"month"},
           "receipt":{"prefix":"RC","period":"month"},"credit_note":{"prefix":"CN","period":"month"},
           "debit_note":{"prefix":"DN","period":"month"},"payment_voucher":{"prefix":"PV","period":"month"}}'::jsonb
$$;

create or replace function auprom_mt_demo._acct_formats(p jsonb) returns jsonb
language plpgsql immutable set search_path = pg_catalog as $$
declare d jsonb := auprom_mt_demo._acct_default_formats(); t text; o jsonb := '{}'::jsonb; f jsonb; prefix text; period text; w int;
begin
  p := coalesce(p, '{}'::jsonb);
  foreach t in array array['quotation','invoice','tax_invoice_abb','tax_invoice','receipt','credit_note','debit_note','payment_voucher'] loop
    f := coalesce(p -> t, '{}'::jsonb);
    prefix := upper(btrim(coalesce(f ->> 'prefix', d -> t ->> 'prefix')));
    if prefix !~ '^[A-Z0-9/-]{1,10}$' then raise exception 'คำนำหน้าเลขเอกสารต้องเป็น A-Z 0-9 / - ไม่เกิน 10 ตัว'; end if;
    period := coalesce(f ->> 'period', 'month');
    if period not in ('month','year','none') then raise exception 'รูปแบบงวดเลขเอกสารไม่ถูกต้อง'; end if;
    o := o || jsonb_build_object(t, jsonb_build_object('prefix', prefix, 'period', period));
  end loop;
  w := coalesce((p ->> 'width')::int, 4);
  if w not between 3 and 6 then raise exception 'จำนวนหลักเลขรันต้องเป็น 3–6'; end if;
  return o || jsonb_build_object('yearStyle', case when p ->> 'yearStyle' = 'be' then 'be' else 'ce' end, 'width', w);
end $$;

create or replace function auprom_mt_demo._acct_period_key(p_period text, p_year_style text, d date) returns text
language sql immutable set search_path = pg_catalog as $$
  select case p_period
    when 'none' then ''
    when 'year' then (extract(year from d)::int + case when p_year_style = 'be' then 543 else 0 end)::text
    else lpad(((extract(year from d)::int + case when p_year_style = 'be' then 543 else 0 end) % 100)::text, 2, '0') || to_char(d, 'MM') end
$$;

create or replace function auprom_mt_demo._acct_settings_json(g uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select jsonb_build_object(
    'legalName', coalesce(s.legal_name, ''), 'branchKind', coalesce(s.branch_kind, 'hq'), 'branchNo', coalesce(s.branch_no, ''),
    'taxId', coalesce(s.tax_id, ''), 'address', coalesce(s.address, ''), 'phone', coalesce(s.phone, ''),
    'vatRegistered', coalesce(s.vat_registered, false), 'vatRate', coalesce(s.vat_rate, 7),
    'pricesIncludeVat', coalesce(s.prices_include_vat, false), 'promptpayId', coalesce(s.promptpay_id, ''),
    'whtDefaultRate', coalesce(s.wht_default_rate, 3), 'warrantyText', coalesce(s.warranty_text, ''),
    'docFormats', auprom_mt_demo._acct_formats(s.doc_formats), 'cnAllowAbbreviated', coalesce(s.cn_allow_abbreviated, false),
    'garageName', ga.name, 'garageAddress', ga.address, 'garagePhone', ga.phone, 'configured', s.garage_id is not null)
  from auprom_mt_demo.garages ga left join auprom_mt_demo.acct_settings s on s.garage_id = ga.garage_id
  where ga.garage_id = g
$$;

-- ยอดเอกสาร: ปัดทีละบรรทัด (2 ตำแหน่ง ปัดครึ่งขึ้น) ; ราคารวม VAT: ฐาน = รวม×100/(100+อัตรา) ; ราคาไม่รวม VAT: VAT = ฐาน×อัตรา/100
create or replace function auprom_mt_demo._acct_totals(p_lines jsonb, p_discount numeric, p_vat boolean, p_rate numeric, p_incl boolean) returns jsonb
language plpgsql immutable set search_path = pg_catalog as $$
declare l jsonb; out_lines jsonb := '[]'::jsonb; k text; nm text; qty numeric; up numeric; amt numeric;
        s_lab numeric := 0; s_par numeric := 0; s_oth numeric := 0; gross numeric; disc numeric; base numeric; vat numeric; total numeric;
begin
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'ต้องมีรายการอย่างน้อย 1 รายการ'; end if;
  if jsonb_array_length(p_lines) > 200 then raise exception 'รายการเกิน 200 บรรทัด'; end if;
  for l in select value from jsonb_array_elements(p_lines) loop
    k := coalesce(l ->> 'kind', 'other');
    if k not in ('labor','part','other') then k := 'other'; end if;
    nm := btrim(coalesce(l ->> 'name', ''));
    if nm = '' then raise exception 'รายการต้องมีชื่อ'; end if;
    qty := coalesce(nullif(l ->> 'qty', '')::numeric, 1);
    up := coalesce(nullif(l ->> 'unitPrice', '')::numeric, 0);
    if qty <= 0 or qty > 100000 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
    if up < 0 or up > 100000000 then raise exception 'ราคาต่อหน่วยต้องไม่ติดลบ'; end if;
    amt := round(qty * up, 2);
    if k = 'labor' then s_lab := s_lab + amt; elsif k = 'part' then s_par := s_par + amt; else s_oth := s_oth + amt; end if;
    out_lines := out_lines || jsonb_build_object('kind', k, 'name', left(nm, 300), 'qty', qty, 'unit', left(coalesce(l ->> 'unit', ''), 20),
                                                'unitPrice', round(up, 2), 'amount', amt);
  end loop;
  gross := s_lab + s_par + s_oth;
  disc := round(coalesce(p_discount, 0), 2);
  if disc < 0 or disc > gross then raise exception 'ส่วนลดต้องอยู่ระหว่าง 0 ถึงยอดรวม'; end if;
  if not p_vat then
    base := gross - disc; vat := 0; total := base;
  elsif p_incl then
    total := gross - disc; base := round(total * 100 / (100 + p_rate), 2); vat := total - base;
  else
    base := gross - disc; vat := round(base * p_rate / 100, 2); total := base + vat;
  end if;
  return jsonb_build_object('lines', out_lines, 'sumLabor', s_lab, 'sumParts', s_par, 'sumOther', s_oth, 'discount', disc,
                            'base', base, 'vat', vat, 'total', total);
end $$;

-- ยอดตั้งหนี้ของเอกสารหลัก: ยอด + ใบเพิ่มหนี้ − ใบลดหนี้ − รับชำระ (รวม WHT)
create or replace function auprom_mt_demo._acct_balance(g uuid, root uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select jsonb_build_object(
    'total', d.total,
    'debited', coalesce((select sum(x.total) from auprom_mt_demo.acct_documents x where x.garage_id = g and x.root_doc_id = root and x.doc_type = 'debit_note' and x.status = 'issued'), 0),
    'credited', coalesce((select sum(x.total) from auprom_mt_demo.acct_documents x where x.garage_id = g and x.root_doc_id = root and x.doc_type = 'credit_note' and x.status = 'issued'), 0),
    'settled', coalesce((select sum(p.settle_amount) from auprom_mt_demo.acct_payments p where p.garage_id = g and p.root_doc_id = root and p.voided_at is null), 0),
    'wht', coalesce((select sum(p.wht_amount) from auprom_mt_demo.acct_payments p where p.garage_id = g and p.root_doc_id = root and p.voided_at is null), 0))
  from auprom_mt_demo.acct_documents d where d.garage_id = g and d.doc_id = root
$$;

create or replace function auprom_mt_demo._acct_is_receivable(d auprom_mt_demo.acct_documents) returns boolean
language sql immutable set search_path = pg_catalog as $$
  select d.doc_type in ('invoice','tax_invoice','tax_invoice_abb') and d.root_doc_id = d.doc_id
     and not exists (select 1 from auprom_mt_demo.acct_deposit_tax l where l.garage_id = d.garage_id and l.doc_id = d.doc_id)
$$;

create or replace function auprom_mt_demo._acct_doc_json(d auprom_mt_demo.acct_documents) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare b jsonb; outstanding numeric; st text := '';
begin
  if auprom_mt_demo._acct_is_receivable(d) then
    b := auprom_mt_demo._acct_balance(d.garage_id, d.doc_id);
    outstanding := (b->>'total')::numeric + (b->>'debited')::numeric - (b->>'credited')::numeric - (b->>'settled')::numeric;
    st := case when d.status = 'cancelled' then 'cancelled' when outstanding <= 0 then 'paid'
               when (b->>'settled')::numeric > 0 then 'partial' else 'unpaid' end;
  end if;
  return jsonb_build_object(
    'docId', d.doc_id, 'docType', d.doc_type, 'docNo', d.doc_no, 'issueDate', d.issue_date, 'dueDate', d.due_date, 'status', d.status,
    'jobRef', d.job_ref, 'jobNo', d.job_no, 'partyId', d.party_id, 'partyKind', d.party_kind, 'buyer', d.buyer, 'seller', d.seller,
    'vehicle', d.vehicle, 'lines', d.lines, 'refDocId', d.ref_doc_id, 'refDoc', d.ref_doc, 'rootDocId', d.root_doc_id,
    'vatRegistered', d.vat_registered, 'pricesIncludeVat', d.prices_include_vat, 'vatRate', d.vat_rate,
    'sumLabor', d.sum_labor, 'sumParts', d.sum_parts, 'sumOther', d.sum_other, 'discount', d.discount,
    'base', d.base_amount, 'vat', d.vat_amount, 'total', d.total, 'combinedReceipt', d.combined_receipt,
    'warranty', d.warranty, 'reason', d.reason, 'note', d.note, 'contentHash', d.content_hash,
    'createdByEmail', d.created_by_email, 'createdAt', auprom_mt_demo._iso(d.created_at),
    'cancelledAt', auprom_mt_demo._iso(d.cancelled_at), 'cancelledByEmail', d.cancelled_by_email, 'cancelReason', d.cancel_reason,
    'replacesDocId', d.replaces_doc_id, 'replacesDocNo', d.replaces_doc_no,
    'replacedByDocId', (select x.doc_id from auprom_mt_demo.acct_documents x where x.garage_id = d.garage_id and x.replaces_doc_id = d.doc_id limit 1),
    'replacedByDocNo', (select x.doc_no from auprom_mt_demo.acct_documents x where x.garage_id = d.garage_id and x.replaces_doc_id = d.doc_id limit 1),
    'receivable', auprom_mt_demo._acct_is_receivable(d),
    'depositTaxInvoice', exists (select 1 from auprom_mt_demo.acct_deposit_tax l where l.garage_id = d.garage_id and l.doc_id = d.doc_id),
    -- ใบที่ถูกยกเลิกแล้วออกใบใหม่แทน: มัดจำที่ตัดไว้แสดงที่ใบใหม่ใบเดียว → ใบที่ยกเลิกไม่แสดงบรรทัดหักมัดจำ
    'depositOffsets', case when d.status = 'cancelled' and exists (select 1 from auprom_mt_demo.acct_documents r where r.garage_id = d.garage_id and r.replaces_doc_id = d.doc_id)
                           then '[]'::jsonb else auprom_mt_demo._acct_deposit_offsets(d.garage_id, d) end,
    'balance', case when b is null then null else b || jsonb_build_object('outstanding', outstanding) end,
    'payStatus', st);
end $$;

create or replace function auprom_mt_demo._acct_payment_json(p auprom_mt_demo.acct_payments) returns jsonb
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select jsonb_build_object('paymentId', p.payment_id, 'docId', p.doc_id, 'rootDocId', p.root_doc_id,
    'docNo', (select d.doc_no from auprom_mt_demo.acct_documents d where d.garage_id = p.garage_id and d.doc_id = p.doc_id),
    'kind', p.kind, 'method', p.method, 'settleAmount', p.settle_amount, 'amount', p.amount, 'whtRate', p.wht_rate, 'whtBase', p.wht_base,
    'whtAmount', p.wht_amount, 'whtCertNo', p.wht_cert_no, 'paidOn', p.paid_on, 'reference', p.reference, 'note', p.note,
    'jobRef', p.job_ref, 'payerName', p.payer_name, 'partyKind', p.party_kind, 'depositTaxInvoice', p.deposit_tax_invoice,
    'depositTaxDocId', (select x.doc_id from auprom_mt_demo.acct_deposit_tax l join auprom_mt_demo.acct_documents x on x.garage_id = l.garage_id and x.doc_id = l.doc_id
                         where l.garage_id = p.garage_id and l.payment_id = p.payment_id and x.status = 'issued'),
    'depositTaxDocNo', (select x.doc_no from auprom_mt_demo.acct_deposit_tax l join auprom_mt_demo.acct_documents x on x.garage_id = l.garage_id and x.doc_id = l.doc_id
                         where l.garage_id = p.garage_id and l.payment_id = p.payment_id and x.status = 'issued'),
    'recordedByEmail', p.recorded_by_email, 'createdAt', auprom_mt_demo._iso(p.created_at), 'voidedAt', auprom_mt_demo._iso(p.voided_at),
    'voidedByEmail', p.voided_by_email, 'voidReason', p.void_reason)
$$;

create or replace function auprom_mt_demo._acct_me_email() returns text
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select coalesce((select email from auprom_mt_demo.app_users where user_id = auprom_mt_demo.current_user_id()), '')
$$;

-- ── ตั้งค่า ──
create or replace function auprom_mt_demo.app_acct_settings() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('read');
begin
  return auprom_mt_demo._acct_settings_json(g) || jsonb_build_object(
    'canEdit', auprom_mt_demo.has_access(g, null, '{owner}'::text[]),
    'canIssue', auprom_mt_demo.has_access(g, null, '{owner,manager,creator,accountant,advisor}'::text[]));
end $$;

create or replace function auprom_mt_demo.app_acct_set_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('owner'); tax text; vreg boolean := coalesce((p->>'vatRegistered')::boolean, false);
        rate numeric := coalesce(nullif(p->>'vatRate', '')::numeric, 7); pp text := regexp_replace(coalesce(p->>'promptpayId', ''), '[\s-]', '', 'g');
        bk text := coalesce(p->>'branchKind', 'hq'); bn text := btrim(coalesce(p->>'branchNo', ''));
begin
  tax := auprom_mt_demo._acct_check_tax_id(p->>'taxId', 'อู่');
  if bk not in ('hq','branch') then raise exception 'ประเภทสาขาไม่ถูกต้อง'; end if;
  if bk = 'branch' and bn !~ '^[0-9]{1,5}$' then raise exception 'ใส่เลขที่สาขา (ตัวเลข 1–5 หลัก)'; end if;
  if bk = 'hq' then bn := ''; end if;
  if rate < 0 or rate > 30 then raise exception 'อัตรา VAT ต้องอยู่ระหว่าง 0–30%%'; end if;
  if vreg and (btrim(coalesce(p->>'legalName', '')) = '' or btrim(coalesce(p->>'address', '')) = '' or tax = '') then
    raise exception 'อู่ที่จด VAT ต้องใส่ชื่อตามทะเบียน ที่อยู่ และเลขประจำตัวผู้เสียภาษี';
  end if;
  if pp <> '' and pp !~ '^([0-9]{10}|[0-9]{13}|[0-9]{15})$' then raise exception 'พร้อมเพย์ต้องเป็นเบอร์มือถือ 10 หลัก เลขผู้เสียภาษี/บัตรประชาชน 13 หลัก หรือ e-Wallet 15 หลัก'; end if;
  insert into auprom_mt_demo.acct_settings as s (garage_id, legal_name, branch_kind, branch_no, tax_id, address, phone, vat_registered, vat_rate,
         prices_include_vat, promptpay_id, wht_default_rate, warranty_text, doc_formats, cn_allow_abbreviated)
  values (g, btrim(coalesce(p->>'legalName', '')), bk, bn, tax, btrim(coalesce(p->>'address', '')), btrim(coalesce(p->>'phone', '')), vreg, rate,
          coalesce((p->>'pricesIncludeVat')::boolean, false), pp, coalesce(nullif(p->>'whtDefaultRate', '')::numeric, 3),
          left(coalesce(p->>'warrantyText', ''), 500), auprom_mt_demo._acct_formats(p->'docFormats'), coalesce((p->>'cnAllowAbbreviated')::boolean, false))
  on conflict (garage_id) do update set legal_name = excluded.legal_name, branch_kind = excluded.branch_kind, branch_no = excluded.branch_no,
    tax_id = excluded.tax_id, address = excluded.address, phone = excluded.phone, vat_registered = excluded.vat_registered,
    vat_rate = excluded.vat_rate, prices_include_vat = excluded.prices_include_vat, promptpay_id = excluded.promptpay_id,
    wht_default_rate = excluded.wht_default_rate, warranty_text = excluded.warranty_text, doc_formats = excluded.doc_formats,
    -- ไม่ส่งคีย์มา (หน้าจอรุ่นเก่า) = คงค่าเดิม
    cn_allow_abbreviated = case when p ? 'cnAllowAbbreviated' then excluded.cn_allow_abbreviated else s.cn_allow_abbreviated end;
  return auprom_mt_demo.app_acct_settings();
end $$;

-- ── ลูกค้า (ข้อมูลภาษี) / บริษัทประกัน ──
create or replace function auprom_mt_demo._acct_party_json(r auprom_mt_demo.acct_parties) returns jsonb
language sql immutable set search_path = pg_catalog as $$
  select jsonb_build_object('partyId', r.party_id, 'kind', r.kind, 'ref', r.ref, 'name', r.name, 'taxId', r.tax_id,
    'branchKind', r.branch_kind, 'branchNo', r.branch_no, 'address', r.address, 'phone', r.phone, 'email', r.email,
    'creditDays', r.credit_days, 'requiredDocs', to_jsonb(r.required_docs), 'active', r.active)
$$;

create or replace function auprom_mt_demo.app_acct_parties() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('read');
begin
  return coalesce((select jsonb_agg(auprom_mt_demo._acct_party_json(r) order by r.kind, r.name) from auprom_mt_demo.acct_parties r where r.garage_id = g), '[]'::jsonb);
end $$;

create or replace function auprom_mt_demo.app_acct_save_party(p jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('issue'); r auprom_mt_demo.acct_parties; pid uuid := nullif(p->>'partyId', '')::uuid;
        k text := coalesce(p->>'kind', 'person'); bk text := coalesce(p->>'branchKind', 'hq'); bn text := btrim(coalesce(p->>'branchNo', ''));
        v_ref text := btrim(coalesce(p->>'ref', '')); docs text[];
begin
  if k not in ('person','company','insurer') then raise exception 'ประเภทลูกค้าไม่ถูกต้อง'; end if;
  if btrim(coalesce(p->>'name', '')) = '' then raise exception 'ใส่ชื่อลูกค้า'; end if;
  if bk not in ('hq','branch') then bk := 'hq'; end if;
  if bk = 'branch' and bn !~ '^[0-9]{1,5}$' then raise exception 'ใส่เลขที่สาขา (ตัวเลข 1–5 หลัก)'; end if;
  if bk = 'hq' then bn := ''; end if;
  docs := coalesce((select array_agg(left(btrim(x), 120)) from jsonb_array_elements_text(coalesce(p->'requiredDocs', '[]'::jsonb)) x where btrim(x) <> ''), '{}');
  if array_length(docs, 1) > 40 then raise exception 'รายการเอกสารที่ต้องใช้เกิน 40 รายการ'; end if;
  if pid is null and v_ref <> '' then select r0.party_id into pid from auprom_mt_demo.acct_parties r0 where r0.garage_id = g and r0.ref = v_ref; end if;
  if pid is null then
    insert into auprom_mt_demo.acct_parties (garage_id, kind, ref, name, tax_id, branch_kind, branch_no, address, phone, email, credit_days, required_docs, active)
    values (g, k, v_ref, btrim(p->>'name'), auprom_mt_demo._acct_check_tax_id(p->>'taxId', 'ลูกค้า'), bk, bn, btrim(coalesce(p->>'address', '')),
            btrim(coalesce(p->>'phone', '')), btrim(coalesce(p->>'email', '')), coalesce(nullif(p->>'creditDays', '')::int, 0), docs,
            coalesce((p->>'active')::boolean, true))
    returning * into r;
  else
    update auprom_mt_demo.acct_parties set kind = k, ref = v_ref, name = btrim(p->>'name'), tax_id = auprom_mt_demo._acct_check_tax_id(p->>'taxId', 'ลูกค้า'),
           branch_kind = bk, branch_no = bn, address = btrim(coalesce(p->>'address', '')), phone = btrim(coalesce(p->>'phone', '')),
           email = btrim(coalesce(p->>'email', '')), credit_days = coalesce(nullif(p->>'creditDays', '')::int, 0), required_docs = docs,
           active = coalesce((p->>'active')::boolean, true)
     where garage_id = g and party_id = pid returning * into r;
    if not found then raise exception 'ไม่พบลูกค้า'; end if;
  end if;
  return auprom_mt_demo._acct_party_json(r);
end $$;

-- ── ออกเอกสาร ──
create or replace function auprom_mt_demo.app_acct_issue(p jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
#variable_conflict use_variable
declare
  g uuid := auprom_mt_demo._acct_guard('issue');
  s jsonb; t text := coalesce(p->>'docType', '');
  vat_on boolean; rate numeric; incl boolean;
  is_tax boolean := t in ('tax_invoice_abb','tax_invoice','credit_note','debit_note');
  seller jsonb; buyer jsonb; vehicle jsonb := '{}'::jsonb; pk text := 'person';
  party auprom_mt_demo.acct_parties; party_id uuid;
  jb auprom_mt_demo.jobs; v auprom_mt_demo.vehicles; job_ref text := btrim(coalesce(p->>'jobRef', '')); job_no text := '';
  refd auprom_mt_demo.acct_documents; ref_id uuid := nullif(p->>'refDocId', '')::uuid; refj jsonb := '{}'::jsonb; root uuid;
  tot jsonb; fmt jsonb; per text; pkey text; n int; dno text; d date := auprom_mt_demo._acct_today(); due date;
  content jsonb; reason text := btrim(coalesce(p->>'reason', '')); prior numeric; new_id uuid := gen_random_uuid(); doc auprom_mt_demo.acct_documents;
  warranty text;
  dep_id uuid := nullif(p->>'depositPaymentId', '')::uuid; dep auprom_mt_demo.acct_payments; linked uuid;
  replaces uuid := nullif(p->>'replacesDocId', '')::uuid; repl auprom_mt_demo.acct_documents; dupno text;
begin
  if t not in ('quotation','invoice','tax_invoice_abb','tax_invoice','receipt','credit_note','debit_note') then raise exception 'ประเภทเอกสารไม่ถูกต้อง'; end if;
  -- ออกแทนใบเดิม: ทำได้เฉพาะผ่าน app_acct_void_reissue (ตั้งค่า reissue_of ในธุรกรรมเดียวกัน) และใบเดิมต้องเป็นใบกำกับภาษีที่ถูกยกเลิกแล้ว
  if replaces is not null then
    if coalesce(current_setting('auprom_mt_demo.reissue_of', true), '') <> replaces::text then
      raise exception 'ออกแทนใบเดิมต้องใช้ปุ่ม "ยกเลิกแล้วออกใบใหม่"';
    end if;
    select * into repl from auprom_mt_demo.acct_documents where garage_id = g and doc_id = replaces;
    if not found or repl.doc_type <> 'tax_invoice' or t <> 'tax_invoice' or repl.status <> 'cancelled' then
      raise exception 'ออกแทนได้เฉพาะใบกำกับภาษีเต็มรูปที่ยกเลิกแล้ว';
    end if;
  end if;
  s := auprom_mt_demo._acct_settings_json(g);
  vat_on := (s->>'vatRegistered')::boolean; rate := (s->>'vatRate')::numeric; incl := (s->>'pricesIncludeVat')::boolean;
  if is_tax and not vat_on then
    raise exception 'อู่นี้ไม่ได้จดทะเบียนภาษีมูลค่าเพิ่ม จึงออกใบกำกับภาษี/ใบลดหนี้/ใบเพิ่มหนี้ไม่ได้' using errcode = '42501';
  end if;
  -- ใบกำกับภาษีค่ามัดจำ (ออกตอนรับเงินมัดจำ): ยอด = เงินมัดจำ (รวม VAT) ; ไม่ใช่เอกสารตั้งหนี้ ; ผูกกับเงินมัดจำ
  if dep_id is not null then
    if t not in ('tax_invoice','tax_invoice_abb') then raise exception 'ใบกำกับภาษีค่ามัดจำต้องเป็นใบกำกับภาษี'; end if;
    if ref_id is not null then raise exception 'ใบกำกับภาษีค่ามัดจำอ้างอิงเอกสารอื่นไม่ได้'; end if;
    select * into dep from auprom_mt_demo.acct_payments where garage_id = g and payment_id = dep_id for update;
    if not found or dep.kind <> 'deposit' then raise exception 'ไม่พบเงินมัดจำ'; end if;
    if dep.voided_at is not null then raise exception 'เงินมัดจำนี้ถูกยกเลิกแล้ว'; end if;
    if not dep.deposit_tax_invoice then raise exception 'เงินมัดจำนี้เลือกออกใบกำกับภาษีตอนใบสุดท้าย (ไม่ต้องออกใบกำกับภาษีค่ามัดจำ)'; end if;
    select x.doc_id into linked from auprom_mt_demo.acct_deposit_tax l join auprom_mt_demo.acct_documents x on x.garage_id = l.garage_id and x.doc_id = l.doc_id
     where l.garage_id = g and l.payment_id = dep_id and x.status = 'issued';
    if linked is not null then raise exception 'เงินมัดจำนี้ออกใบกำกับภาษีแล้ว'; end if;
    if job_ref = '' then job_ref := dep.job_ref; end if;
    p := p || jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('kind', 'other', 'name',
           'เงินมัดจำ' || coalesce(' ใบงาน ' || (select j.job_no from auprom_mt_demo.jobs j where j.garage_id = g and dep.job_ref <> '' and (j.legacy_id = dep.job_ref or j.job_id::text = dep.job_ref) limit 1), ''),
           'qty', 1, 'unitPrice', dep.settle_amount)), 'discount', 0);
    incl := true;
    if party_id is null and coalesce(p->'buyer', 'null'::jsonb) = 'null'::jsonb and dep.payer_name <> '' then
      p := p || jsonb_build_object('buyer', jsonb_build_object('name', dep.payer_name, 'kind', dep.party_kind));
    end if;
  end if;
  seller := jsonb_build_object('name', coalesce(nullif(s->>'legalName', ''), s->>'garageName'), 'address', coalesce(nullif(s->>'address', ''), s->>'garageAddress'),
                               'taxId', s->>'taxId', 'branchKind', s->>'branchKind', 'branchNo', s->>'branchNo',
                               'phone', coalesce(nullif(s->>'phone', ''), s->>'garagePhone'));
  if is_tax and (s->>'taxId') !~ '^[0-9]{13}$' then raise exception 'ตั้งค่าเลขประจำตัวผู้เสียภาษีของอู่ก่อนออกเอกสารภาษี'; end if;
  if t in ('tax_invoice','credit_note','debit_note') and (btrim(s->>'legalName') = '' or btrim(s->>'address') = '') then
    raise exception 'ตั้งค่าชื่อตามทะเบียนและที่อยู่ของอู่ให้ครบก่อนออกใบกำกับภาษีเต็มรูป';
  end if;

  -- เอกสารอ้างอิง
  if ref_id is not null then
    select * into refd from auprom_mt_demo.acct_documents where garage_id = g and doc_id = ref_id;
    if not found then raise exception 'ไม่พบเอกสารอ้างอิง'; end if;
    if refd.status <> 'issued' then raise exception 'เอกสารอ้างอิงถูกยกเลิกแล้ว'; end if;
    if t in ('credit_note','debit_note') and refd.doc_type not in ('tax_invoice','tax_invoice_abb') then
      raise exception 'ใบลดหนี้/ใบเพิ่มหนี้ต้องอ้างอิงใบกำกับภาษี';
    end if;
    if t = 'credit_note' and refd.doc_type = 'tax_invoice_abb' and not coalesce((s->>'cnAllowAbbreviated')::boolean, false) then
      raise exception 'ออกใบลดหนี้อ้างอิงใบกำกับภาษีอย่างย่อไม่ได้ (เปิดได้ในการตั้งค่าภาษีของอู่: "ใบลดหนี้อ้างใบกำกับภาษีอย่างย่อ")';
    end if;
    if t in ('invoice','tax_invoice','tax_invoice_abb','receipt') and refd.doc_type not in ('quotation','invoice','tax_invoice','tax_invoice_abb') then
      raise exception 'อ้างอิงเอกสารประเภทนี้ไม่ได้';
    end if;
    if t = 'invoice' and refd.doc_type <> 'quotation' then raise exception 'ใบแจ้งหนี้อ้างอิงได้เฉพาะใบเสนอราคา'; end if;
    refj := jsonb_build_object('docNo', refd.doc_no, 'docType', refd.doc_type, 'issueDate', refd.issue_date, 'base', refd.base_amount,
                               'vat', refd.vat_amount, 'total', refd.total);
    if job_ref = '' then job_ref := refd.job_ref; end if;
  elsif t in ('credit_note','debit_note') then
    raise exception 'ใบลดหนี้/ใบเพิ่มหนี้ต้องอ้างอิงใบกำกับภาษีเดิม';
  end if;
  if t in ('credit_note','debit_note') and reason = '' then raise exception 'ใส่เหตุผลการลดหนี้/เพิ่มหนี้'; end if;
  root := case
    when dep_id is not null then new_id
    when t in ('quotation') then new_id
    when ref_id is null then new_id
    when refd.doc_type = 'quotation' then new_id
    else refd.root_doc_id end;

  -- ผู้ซื้อ
  party_id := nullif(p->>'partyId', '')::uuid;
  if party_id is not null then
    select * into party from auprom_mt_demo.acct_parties where garage_id = g and acct_parties.party_id = party_id;
    if not found then raise exception 'ไม่พบลูกค้า'; end if;
    buyer := jsonb_build_object('name', party.name, 'address', party.address, 'taxId', party.tax_id, 'branchKind', party.branch_kind,
                                'branchNo', party.branch_no, 'phone', party.phone);
    pk := party.kind;
    if party.credit_days > 0 then due := d + party.credit_days; end if;
  elsif ref_id is not null and coalesce(p->'buyer', 'null'::jsonb) = 'null'::jsonb then
    buyer := refd.buyer; pk := refd.party_kind; party_id := refd.party_id;
  else
    buyer := jsonb_build_object('name', btrim(coalesce(p->'buyer'->>'name', '')), 'address', btrim(coalesce(p->'buyer'->>'address', '')),
                                'taxId', auprom_mt_demo._acct_check_tax_id(p->'buyer'->>'taxId', 'ผู้ซื้อ'),
                                'branchKind', case when p->'buyer'->>'branchKind' = 'branch' then 'branch' else 'hq' end,
                                'branchNo', btrim(coalesce(p->'buyer'->>'branchNo', '')), 'phone', btrim(coalesce(p->'buyer'->>'phone', '')));
    pk := case when p->'buyer'->>'kind' in ('person','company','insurer') then p->'buyer'->>'kind' else 'person' end;
  end if;
  if t in ('tax_invoice','credit_note','debit_note') and (btrim(buyer->>'name') = '' or btrim(buyer->>'address') = '') then
    raise exception 'ใบกำกับภาษีเต็มรูป/ใบลดหนี้/ใบเพิ่มหนี้ ต้องมีชื่อและที่อยู่ผู้ซื้อ (มาตรา 86/4)';
  end if;
  if t <> 'tax_invoice_abb' and btrim(buyer->>'name') = '' then raise exception 'ใส่ชื่อลูกค้า'; end if;
  if nullif(p->>'dueDate', '') is not null then due := (p->>'dueDate')::date; end if;
  if due is not null and due < d then raise exception 'วันครบกำหนดต้องไม่ก่อนวันที่เอกสาร'; end if;

  -- ใบงาน (สำเนาข้อมูลรถ ณ วันออก)
  if job_ref <> '' and not (dep_id is not null and not exists (select 1 from auprom_mt_demo.jobs j where j.garage_id = g and (j.legacy_id = job_ref or j.job_id::text = job_ref))) then
    select * into jb from auprom_mt_demo.jobs j where j.garage_id = g and (j.legacy_id = job_ref or j.job_id::text = job_ref) limit 1;
    if not found then raise exception 'ไม่พบใบงาน'; end if;
    select * into v from auprom_mt_demo.vehicles where garage_id = g and vehicle_id = jb.vehicle_id;
    job_no := jb.job_no;
    vehicle := jsonb_build_object('plate', jb.plate, 'province', coalesce(v.province, ''), 'brand', coalesce(v.brand, ''), 'model', coalesce(v.model, ''),
                                  'vin', coalesce(v.vin, ''), 'mileage', jb.mileage);
  end if;
  if jsonb_typeof(p->'vehicle') = 'object' then
    -- ช่องที่ใบงานไม่มี (เช่น เลขไมล์ตอนส่งมอบ) ผู้ออกเอกสารใส่เพิ่มได้
    vehicle := jsonb_build_object('plate', coalesce(nullif(vehicle->>'plate', ''), btrim(coalesce(p->'vehicle'->>'plate', ''))),
                                  'province', coalesce(nullif(vehicle->>'province', ''), btrim(coalesce(p->'vehicle'->>'province', ''))),
                                  'brand', coalesce(nullif(vehicle->>'brand', ''), btrim(coalesce(p->'vehicle'->>'brand', ''))),
                                  'model', coalesce(nullif(vehicle->>'model', ''), btrim(coalesce(p->'vehicle'->>'model', ''))),
                                  'vin', coalesce(nullif(vehicle->>'vin', ''), btrim(coalesce(p->'vehicle'->>'vin', ''))),
                                  'mileage', coalesce(nullif(btrim(p->'vehicle'->>'mileage'), ''), vehicle->>'mileage', ''));
  end if;
  warranty := btrim(coalesce(p->>'warranty', ''));
  if t = 'receipt' and job_ref <> '' and warranty = '' then warranty := s->>'warrantyText'; end if;

  -- ใบกำกับภาษีเต็มรูปใบสุดท้าย: ต่อใบงาน (และต่อเอกสารตั้งหนี้เดียวกัน) มีที่ใช้งานอยู่ได้ใบเดียว (กันตัดมัดจำ/VAT ซ้ำ)
  -- ใบกำกับภาษีค่ามัดจำไม่นับ ; ใบที่ยกเลิกแล้วไม่นับ (ยกเลิกแล้วออกใหม่ได้)
  if t = 'tax_invoice' and dep_id is null then
    perform pg_advisory_xact_lock(hashtextextended('acct_final_tax:' || g::text || ':' || coalesce(jb.job_id::text, nullif(job_ref, ''), root::text), 0));
    select x.doc_no into dupno from auprom_mt_demo.acct_documents x
     where x.garage_id = g and x.doc_type = 'tax_invoice' and x.status = 'issued'
       and not exists (select 1 from auprom_mt_demo.acct_deposit_tax l where l.garage_id = g and l.doc_id = x.doc_id)
       and (x.root_doc_id = root
            or (job_ref <> '' and (x.job_ref = job_ref
                or (jb.job_id is not null and exists (select 1 from auprom_mt_demo.jobs j2 where j2.garage_id = g and j2.job_id = jb.job_id
                                                        and (j2.legacy_id = x.job_ref or j2.job_id::text = x.job_ref))))))
     order by x.created_at limit 1;
    if dupno is not null then
      raise exception 'ใบงานนี้มีใบกำกับภาษีเต็มรูปที่ใช้งานอยู่แล้ว (%) — ออกซ้ำไม่ได้ ถ้าต้องแก้ไขให้ใช้ "ยกเลิกแล้วออกใบใหม่" หรือออกใบลดหนี้/ใบเพิ่มหนี้', dupno;
    end if;
  end if;

  -- ยอด
  tot := auprom_mt_demo._acct_totals(p->'lines', nullif(p->>'discount', '')::numeric, vat_on, rate, incl);
  if t <> 'quotation' and (tot->>'total')::numeric <= 0 then raise exception 'ยอดเอกสารต้องมากกว่า 0'; end if;
  if t = 'credit_note' then
    select coalesce(sum(base_amount), 0) into prior from auprom_mt_demo.acct_documents
     where garage_id = g and ref_doc_id = ref_id and doc_type = 'credit_note' and status = 'issued';
    if (tot->>'base')::numeric > refd.base_amount - prior then
      raise exception 'ลดหนี้เกินมูลค่าเดิม (ลดได้อีกไม่เกิน %)', refd.base_amount - prior;
    end if;
  end if;

  -- เลขเอกสาร: จองในธุรกรรมนี้ (แถวตัวนับถูกล็อกจนจบธุรกรรม → ออกพร้อมกันได้เลขไม่ซ้ำ ; ล้มเหลว = ไม่เสียเลข)
  fmt := s->'docFormats';
  per := coalesce(fmt->t->>'period', 'month');
  pkey := auprom_mt_demo._acct_period_key(per, fmt->>'yearStyle', d);
  insert into auprom_mt_demo.acct_counters as c (garage_id, doc_type, period_key, last_number) values (g, t, pkey, 1)
  on conflict (garage_id, doc_type, period_key) do update set last_number = c.last_number + 1
  returning last_number into n;
  dno := (fmt->t->>'prefix') || pkey || '-' || lpad(n::text, greatest((fmt->>'width')::int, length(n::text)), '0');

  content := jsonb_build_object('docType', t, 'docNo', dno, 'issueDate', d, 'dueDate', due, 'seller', seller, 'buyer', buyer, 'vehicle', vehicle,
    'jobNo', job_no, 'lines', tot->'lines', 'discount', tot->'discount', 'base', tot->'base', 'vat', tot->'vat', 'total', tot->'total',
    'vatRate', case when vat_on then rate else 0 end, 'pricesIncludeVat', incl, 'refDoc', refj, 'reason', reason, 'warranty', warranty,
    'note', btrim(coalesce(p->>'note', '')), 'combinedReceipt', coalesce((p->>'combinedReceipt')::boolean, false),
    'depositTaxInvoice', dep_id is not null, 'replacesDocNo', coalesce(repl.doc_no, ''));
  insert into auprom_mt_demo.acct_documents (garage_id, doc_id, doc_type, doc_no, period_key, seq, issue_date, due_date, job_ref, job_no, party_id, party_kind,
         buyer, seller, vehicle, lines, ref_doc_id, ref_doc, root_doc_id, vat_registered, prices_include_vat, vat_rate,
         sum_labor, sum_parts, sum_other, discount, base_amount, vat_amount, total, combined_receipt, warranty, reason, note, content_hash,
         created_by, created_by_email, replaces_doc_id, replaces_doc_no)
  values (g, new_id, t, dno, pkey, n, d, due, job_ref, job_no, party_id, pk, buyer, seller, vehicle, tot->'lines', ref_id, refj, root, vat_on, incl,
          case when vat_on then rate else 0 end, (tot->>'sumLabor')::numeric, (tot->>'sumParts')::numeric, (tot->>'sumOther')::numeric,
          (tot->>'discount')::numeric, (tot->>'base')::numeric, (tot->>'vat')::numeric, (tot->>'total')::numeric,
          t in ('tax_invoice','tax_invoice_abb') and coalesce((p->>'combinedReceipt')::boolean, false), warranty, reason,
          btrim(coalesce(p->>'note', '')), auprom_mt_demo._acct_sha(content), auprom_mt_demo.current_user_id(), auprom_mt_demo._acct_me_email(),
          replaces, coalesce(repl.doc_no, ''))
  returning * into doc;
  if dep_id is not null then
    insert into auprom_mt_demo.acct_deposit_tax (garage_id, payment_id, doc_id) values (g, dep_id, new_id)
    on conflict (garage_id, payment_id) do update set doc_id = excluded.doc_id, created_at = now();
  end if;
  return auprom_mt_demo._acct_doc_json(doc);
end $$;

-- ใบกำกับภาษีค่ามัดจำที่ตัดออกจากใบกำกับภาษีใบสุดท้าย d (กัน VAT ซ้ำ):
--   เงินมัดจำถูกตัดเข้าเอกสารหลักของ d แล้ว หรือ (ยังไม่ตัด และเป็นใบงานเดียวกัน)
create or replace function auprom_mt_demo._acct_deposit_offsets(g uuid, d auprom_mt_demo.acct_documents) returns jsonb
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select case when d.doc_type in ('tax_invoice','tax_invoice_abb')
               and not exists (select 1 from auprom_mt_demo.acct_deposit_tax l0 where l0.garage_id = g and l0.doc_id = d.doc_id) then
    coalesce((select jsonb_agg(jsonb_build_object('paymentId', p.payment_id, 'docId', x.doc_id, 'docNo', x.doc_no, 'issueDate', x.issue_date,
                                                 'base', x.base_amount, 'vat', x.vat_amount, 'total', x.total) order by x.issue_date, x.doc_no)
      from auprom_mt_demo.acct_deposit_tax l
      join auprom_mt_demo.acct_payments p on p.garage_id = l.garage_id and p.payment_id = l.payment_id
      join auprom_mt_demo.acct_documents x on x.garage_id = l.garage_id and x.doc_id = l.doc_id
     where l.garage_id = g and p.voided_at is null and x.status = 'issued' and x.doc_id <> d.doc_id
       and (p.root_doc_id = d.root_doc_id or (p.root_doc_id is null and p.job_ref <> '' and p.job_ref = d.job_ref))), '[]'::jsonb)
  else '[]'::jsonb end
$$;

create or replace function auprom_mt_demo.app_acct_cancel(p_doc uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('issue'); doc auprom_mt_demo.acct_documents;
begin
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'ใส่เหตุผลการยกเลิก'; end if;
  select * into doc from auprom_mt_demo.acct_documents where garage_id = g and doc_id = p_doc for update;
  if not found then raise exception 'ไม่พบเอกสาร'; end if;
  if doc.status = 'cancelled' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
  if exists (select 1 from auprom_mt_demo.acct_payments where garage_id = g and (doc_id = p_doc or root_doc_id = p_doc) and voided_at is null) then
    raise exception 'มีการรับชำระอ้างอิงเอกสารนี้ — ยกเลิกรายการรับชำระก่อน';
  end if;
  if exists (select 1 from auprom_mt_demo.acct_documents where garage_id = g and ref_doc_id = p_doc and status = 'issued') then
    raise exception 'มีเอกสารอื่นอ้างอิงเอกสารนี้ (เช่น ใบลดหนี้/ใบเสร็จ) — ยกเลิกเอกสารนั้นก่อน';
  end if;
  if exists (select 1 from auprom_mt_demo.acct_deposit_tax l where l.garage_id = g and l.doc_id = p_doc) then
    if exists (select 1 from auprom_mt_demo.acct_deposit_tax l join auprom_mt_demo.acct_payments p on p.garage_id = l.garage_id and p.payment_id = l.payment_id
                where l.garage_id = g and l.doc_id = p_doc and p.voided_at is null) then
      raise exception 'ใบกำกับภาษีค่ามัดจำ — ยกเลิกรายการรับเงินมัดจำก่อน';
    end if;
  elsif exists (
    select 1 from auprom_mt_demo.acct_deposit_tax l
      join auprom_mt_demo.acct_payments p on p.garage_id = l.garage_id and p.payment_id = l.payment_id
      join auprom_mt_demo.acct_documents x on x.garage_id = l.garage_id and x.doc_id = l.doc_id
     where l.garage_id = g and p.voided_at is null and x.status = 'issued' and x.doc_id <> doc.doc_id
       and ((doc.doc_type in ('tax_invoice','tax_invoice_abb')
             and (p.root_doc_id = doc.root_doc_id or (p.root_doc_id is null and p.job_ref <> '' and p.job_ref = doc.job_ref)))
         or (doc.doc_type = 'invoice' and p.root_doc_id = doc.doc_id))) then
    raise exception 'มีใบกำกับภาษีค่ามัดจำที่ตัดยอดกับเอกสารนี้ — ยกเลิกใบกำกับภาษีค่ามัดจำก่อน';
  end if;
  update auprom_mt_demo.acct_documents set status = 'cancelled', cancelled_at = now(), cancelled_by_email = auprom_mt_demo._acct_me_email(),
         cancel_reason = left(btrim(p_reason), 500)
   where garage_id = g and doc_id = p_doc returning * into doc;
  return auprom_mt_demo._acct_doc_json(doc);
end $$;

-- ── ยกเลิกแล้วออกใบกำกับภาษีเต็มรูปใบใหม่ ──
-- p = {docId, reason, doc?: {…เหมือน app_acct_issue (ไม่ใส่ = ใช้เนื้อหาเดิมทุกอย่าง)}}
-- ธุรกรรมเดียว: ยกเลิกใบเดิม (เก็บไว้ ไม่ลบ มีเหตุผล) → ออกใบใหม่เลขใหม่ (ชี้ใบเดิม "ออกแทน") → ย้ายรายการรับเงิน/มัดจำที่ยังใช้อยู่ไปที่ใบใหม่
-- มัดจำจึงถูกตัดที่ใบที่ใช้งานอยู่ใบเดียว ; ใบเดิมไม่เข้ารายงานภาษีขาย/ภ.พ.30 (status = cancelled)
create or replace function auprom_mt_demo.app_acct_void_reissue(p jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('issue'); old auprom_mt_demo.acct_documents; nd auprom_mt_demo.acct_documents; payload jsonb; newdoc jsonb;
        rsn text := btrim(coalesce(p->>'reason', '')); new_id uuid; b jsonb; outstanding numeric;
begin
  if rsn = '' then raise exception 'ใส่เหตุผลการยกเลิก'; end if;
  select * into old from auprom_mt_demo.acct_documents where garage_id = g and doc_id = nullif(p->>'docId', '')::uuid for update;
  if not found then raise exception 'ไม่พบเอกสาร'; end if;
  if old.doc_type <> 'tax_invoice' then raise exception 'ยกเลิกแล้วออกใบใหม่ใช้ได้เฉพาะใบกำกับภาษีเต็มรูป (ใบอื่นให้ยกเลิกแล้วออกใหม่เอง)'; end if;
  if old.status <> 'issued' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
  if exists (select 1 from auprom_mt_demo.acct_deposit_tax l where l.garage_id = g and l.doc_id = old.doc_id) then
    raise exception 'ใบกำกับภาษีค่ามัดจำ — ยกเลิกแล้วออกใหม่ไม่ได้ (ยกเลิกรายการรับเงินมัดจำแทน)';
  end if;
  if exists (select 1 from auprom_mt_demo.acct_documents where garage_id = g and ref_doc_id = old.doc_id and status = 'issued') then
    raise exception 'มีเอกสารอื่นอ้างอิงเอกสารนี้ (เช่น ใบเสร็จ/ใบลดหนี้/ใบเพิ่มหนี้) — ยกเลิกเอกสารนั้นก่อน';
  end if;
  -- เนื้อหาเริ่มต้น = ใบเดิม ; ค่าที่ส่งมาทับได้ ; อ้างอิงเอกสาร/ใบงานเดิมเสมอ
  payload := jsonb_build_object('lines', old.lines, 'discount', old.discount, 'note', old.note, 'warranty', old.warranty,
                                'combinedReceipt', old.combined_receipt, 'dueDate', old.due_date, 'vehicle', old.vehicle)
             || coalesce(p->'doc', '{}'::jsonb);
  if coalesce(payload->'buyer', 'null'::jsonb) = 'null'::jsonb and nullif(payload->>'partyId', '') is null and old.ref_doc_id is null then
    payload := payload || jsonb_build_object('buyer', old.buyer || jsonb_build_object('kind', old.party_kind));
    if old.party_id is not null then payload := payload || jsonb_build_object('partyId', old.party_id); end if;
  end if;
  payload := payload || jsonb_build_object('docType', 'tax_invoice', 'replacesDocId', old.doc_id, 'refDocId', old.ref_doc_id,
                                           'jobRef', old.job_ref, 'depositPaymentId', null);
  perform set_config('auprom_mt_demo.reissue_of', old.doc_id::text, true);
  update auprom_mt_demo.acct_documents set status = 'cancelled', cancelled_at = now(), cancelled_by_email = auprom_mt_demo._acct_me_email(),
         cancel_reason = left('ยกเลิกแล้วออกใบใหม่: ' || rsn, 500)
   where garage_id = g and doc_id = old.doc_id;
  newdoc := auprom_mt_demo.app_acct_issue(payload);
  perform set_config('auprom_mt_demo.reissue_of', '', true);
  new_id := (newdoc->>'docId')::uuid;
  -- รายการรับเงิน/มัดจำที่ยังไม่ถูกยกเลิก ย้ายมาที่ใบใหม่ (ตัดมัดจำที่ใบที่ใช้งานอยู่ใบเดียว)
  update auprom_mt_demo.acct_payments set doc_id = case when doc_id = old.doc_id then new_id else doc_id end,
         root_doc_id = case when root_doc_id = old.doc_id then new_id else root_doc_id end
   where garage_id = g and voided_at is null and (doc_id = old.doc_id or root_doc_id = old.doc_id);
  select * into nd from auprom_mt_demo.acct_documents where garage_id = g and doc_id = new_id;
  if auprom_mt_demo._acct_is_receivable(nd) then
    b := auprom_mt_demo._acct_balance(g, nd.doc_id);
    outstanding := (b->>'total')::numeric + (b->>'debited')::numeric - (b->>'credited')::numeric - (b->>'settled')::numeric;
    if outstanding < 0 then raise exception 'ยอดใบใหม่น้อยกว่ายอดที่รับชำระแล้ว — แก้ยอดไม่ได้ (ใช้ใบลดหนี้แทน)'; end if;
  end if;
  return auprom_mt_demo._acct_doc_json(nd);
end $$;

-- รายการเอกสาร: p = {period:'YYYY-MM', jobRef, docType, limit}
create or replace function auprom_mt_demo.app_acct_documents(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('read'); per text := nullif(p->>'period', ''); d0 date; d1 date;
begin
  if per is not null then
    if per !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'งวดต้องเป็น YYYY-MM'; end if;
    d0 := (per || '-01')::date; d1 := (d0 + interval '1 month')::date;
  end if;
  return coalesce((select jsonb_agg(auprom_mt_demo._acct_doc_json(x) order by x.issue_date desc, x.created_at desc)
    from (select * from auprom_mt_demo.acct_documents d
           where d.garage_id = g
             and (d0 is null or (d.issue_date >= d0 and d.issue_date < d1))
             and (nullif(p->>'jobRef', '') is null or d.job_ref = p->>'jobRef')
             and (nullif(p->>'docType', '') is null or d.doc_type = p->>'docType')
           order by d.issue_date desc, d.created_at desc
           limit least(coalesce(nullif(p->>'limit', '')::int, 1000), 5000)) x), '[]'::jsonb);
end $$;

create or replace function auprom_mt_demo.app_acct_document(p_doc uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('read'); doc auprom_mt_demo.acct_documents;
begin
  select * into doc from auprom_mt_demo.acct_documents where garage_id = g and doc_id = p_doc;
  if not found then raise exception 'ไม่พบเอกสาร'; end if;
  return auprom_mt_demo._acct_doc_json(doc) || jsonb_build_object(
    -- ใบที่ถูกยกเลิกแล้วออกใบใหม่แทน: รายการรับเงิน/มัดจำถูกย้ายไปใบใหม่แล้ว → ไม่แสดงในบล็อก "การชำระเงิน" ของใบที่ยกเลิก (กันเห็นยอดซ้ำ)
    'payments', case when doc.status = 'cancelled' and exists (select 1 from auprom_mt_demo.acct_documents r where r.garage_id = g and r.replaces_doc_id = doc.doc_id)
                     then '[]'::jsonb
                     else coalesce((select jsonb_agg(auprom_mt_demo._acct_payment_json(x) order by x.paid_on, x.created_at) from auprom_mt_demo.acct_payments x
                          where x.garage_id = g and x.root_doc_id = doc.root_doc_id), '[]'::jsonb) end,
    'related', coalesce((select jsonb_agg(jsonb_build_object('docId', x.doc_id, 'docType', x.doc_type, 'docNo', x.doc_no, 'issueDate', x.issue_date,
                          'status', x.status, 'total', x.total) order by x.created_at) from auprom_mt_demo.acct_documents x
                          where x.garage_id = g and (x.root_doc_id = doc.root_doc_id or x.ref_doc_id = doc.doc_id or x.doc_id = doc.ref_doc_id) and x.doc_id <> doc.doc_id), '[]'::jsonb),
    'promptpayId', (select promptpay_id from auprom_mt_demo.acct_settings where garage_id = g),
    'signatures', auprom_mt_demo.app_acct_signatures('document', p_doc::text));
end $$;

-- ── รับชำระ ──
-- p = {docId?, kind:'payment'|'deposit', method, settleAmount, withWht, whtRate?, whtCertNo, paidOn, reference, note, jobRef, payerName, depositTaxInvoice}
-- WHT = อัตรา × ฐานก่อน VAT ของยอดที่ชำระ (ฐาน = ยอดที่ชำระ × ฐานเอกสาร / ยอดรวมเอกสาร) ; ค่าเริ่มต้น 3% (ตั้งต่ออู่ได้)
create or replace function auprom_mt_demo.app_acct_record_payment(p jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('issue'); s jsonb := auprom_mt_demo._acct_settings_json(g);
        k text := coalesce(p->>'kind', 'payment'); m text := coalesce(p->>'method', ''); settle numeric := round(coalesce(nullif(p->>'settleAmount', '')::numeric, 0), 2);
        doc auprom_mt_demo.acct_documents; rootd auprom_mt_demo.acct_documents; b jsonb; outstanding numeric; ratio numeric := 1;
        rate numeric := 0; wbase numeric := 0; wamt numeric := 0; paid date := coalesce(nullif(p->>'paidOn', '')::date, auprom_mt_demo._acct_today());
        r auprom_mt_demo.acct_payments; payer text := btrim(coalesce(p->>'payerName', '')); pk text := 'person'; jref text := btrim(coalesce(p->>'jobRef', ''));
begin
  if k not in ('payment','deposit') then raise exception 'ประเภทการรับเงินไม่ถูกต้อง'; end if;
  if m not in ('cash','transfer','promptpay','card','cheque') then raise exception 'เลือกวิธีชำระเงิน'; end if;
  if settle <= 0 then raise exception 'ยอดชำระต้องมากกว่า 0'; end if;
  if paid > auprom_mt_demo._acct_today() then raise exception 'วันที่รับเงินต้องไม่เป็นวันในอนาคต'; end if;
  if nullif(p->>'docId', '') is not null then
    select * into doc from auprom_mt_demo.acct_documents where garage_id = g and doc_id = (p->>'docId')::uuid;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if doc.status <> 'issued' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
    select * into rootd from auprom_mt_demo.acct_documents where garage_id = g and doc_id = doc.root_doc_id;
    if not auprom_mt_demo._acct_is_receivable(rootd) or rootd.status <> 'issued' then raise exception 'เอกสารนี้ไม่ใช่เอกสารตั้งหนี้ (รับชำระกับใบแจ้งหนี้/ใบกำกับภาษี)'; end if;
    b := auprom_mt_demo._acct_balance(g, rootd.doc_id);
    outstanding := (b->>'total')::numeric + (b->>'debited')::numeric - (b->>'credited')::numeric - (b->>'settled')::numeric;
    if settle > outstanding then raise exception 'ยอดชำระเกินยอดค้าง (ค้าง % บาท)', outstanding; end if;
    if rootd.total > 0 then ratio := rootd.base_amount / rootd.total; end if;
    if payer = '' then payer := coalesce(rootd.buyer->>'name', ''); end if;
    pk := rootd.party_kind;
    if jref = '' then jref := rootd.job_ref; end if;
  elsif k = 'payment' then
    raise exception 'การรับชำระต้องเลือกเอกสาร (เงินมัดจำไม่ต้อง)';
  else
    if (s->>'vatRegistered')::boolean then ratio := 100 / (100 + (s->>'vatRate')::numeric); end if;
    if p->>'partyKind' in ('person','company','insurer') then pk := p->>'partyKind'; end if;
  end if;
  if coalesce((p->>'withWht')::boolean, false) then
    rate := coalesce(nullif(p->>'whtRate', '')::numeric, (s->>'whtDefaultRate')::numeric, 3);
    if rate <= 0 or rate > 15 then raise exception 'อัตราหัก ณ ที่จ่ายต้องอยู่ระหว่าง 0–15%%'; end if;
    wbase := round(settle * ratio, 2);
    wamt := round(wbase * rate / 100, 2);
  end if;
  insert into auprom_mt_demo.acct_payments (garage_id, doc_id, root_doc_id, kind, method, settle_amount, amount, wht_rate, wht_base, wht_amount, wht_cert_no,
         paid_on, reference, note, job_ref, payer_name, party_kind, deposit_tax_invoice, recorded_by, recorded_by_email)
  values (g, doc.doc_id, rootd.doc_id, k, m, settle, settle - wamt, rate, wbase, wamt, left(btrim(coalesce(p->>'whtCertNo', '')), 60),
          paid, left(btrim(coalesce(p->>'reference', '')), 120), left(btrim(coalesce(p->>'note', '')), 500), jref, left(payer, 200), pk,
          k = 'deposit' and coalesce((p->>'depositTaxInvoice')::boolean, false), auprom_mt_demo.current_user_id(), auprom_mt_demo._acct_me_email())
  returning * into r;
  return auprom_mt_demo._acct_payment_json(r);
end $$;

create or replace function auprom_mt_demo.app_acct_void_payment(p_payment uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('issue'); r auprom_mt_demo.acct_payments;
begin
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'ใส่เหตุผลการยกเลิก'; end if;
  if exists (select 1 from auprom_mt_demo.acct_deposit_tax l join auprom_mt_demo.acct_documents x on x.garage_id = l.garage_id and x.doc_id = l.doc_id
              where l.garage_id = g and l.payment_id = p_payment and x.status = 'issued') then
    raise exception 'เงินมัดจำนี้ออกใบกำกับภาษีค่ามัดจำแล้ว — ยกเลิกใบกำกับภาษีค่ามัดจำก่อน';
  end if;
  update auprom_mt_demo.acct_payments set voided_at = now(), voided_by_email = auprom_mt_demo._acct_me_email(), void_reason = left(btrim(p_reason), 500)
   where garage_id = g and payment_id = p_payment and voided_at is null returning * into r;
  if not found then raise exception 'ไม่พบรายการ หรือยกเลิกไปแล้ว'; end if;
  return auprom_mt_demo._acct_payment_json(r);
end $$;

-- ตัดเงินมัดจำ (ที่ยังไม่ผูกเอกสาร) เข้ากับเอกสารตั้งหนี้
create or replace function auprom_mt_demo.app_acct_apply_deposit(p_payment uuid, p_doc uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('issue'); r auprom_mt_demo.acct_payments; doc auprom_mt_demo.acct_documents; rootd auprom_mt_demo.acct_documents; b jsonb; outstanding numeric;
begin
  select * into r from auprom_mt_demo.acct_payments where garage_id = g and payment_id = p_payment for update;
  if not found or r.kind <> 'deposit' or r.voided_at is not null or r.doc_id is not null then raise exception 'ไม่พบเงินมัดจำที่ยังไม่ตัด'; end if;
  select * into doc from auprom_mt_demo.acct_documents where garage_id = g and doc_id = p_doc and status = 'issued';
  if not found then raise exception 'ไม่พบเอกสาร'; end if;
  select * into rootd from auprom_mt_demo.acct_documents where garage_id = g and doc_id = doc.root_doc_id;
  if not auprom_mt_demo._acct_is_receivable(rootd) or rootd.status <> 'issued' then raise exception 'เอกสารนี้ไม่ใช่เอกสารตั้งหนี้'; end if;
  b := auprom_mt_demo._acct_balance(g, rootd.doc_id);
  outstanding := (b->>'total')::numeric + (b->>'debited')::numeric - (b->>'credited')::numeric - (b->>'settled')::numeric;
  if r.settle_amount > outstanding then raise exception 'เงินมัดจำมากกว่ายอดค้าง (ค้าง % บาท)', outstanding; end if;
  update auprom_mt_demo.acct_payments set doc_id = doc.doc_id, root_doc_id = rootd.doc_id where garage_id = g and payment_id = p_payment returning * into r;
  return auprom_mt_demo._acct_payment_json(r);
end $$;

create or replace function auprom_mt_demo.app_acct_payments(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('read'); per text := nullif(p->>'period', ''); d0 date; d1 date;
begin
  if per is not null then
    if per !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'งวดต้องเป็น YYYY-MM'; end if;
    d0 := (per || '-01')::date; d1 := (d0 + interval '1 month')::date;
  end if;
  return coalesce((select jsonb_agg(auprom_mt_demo._acct_payment_json(x) order by x.paid_on desc, x.created_at desc) from auprom_mt_demo.acct_payments x
    where x.garage_id = g and (d0 is null or (x.paid_on >= d0 and x.paid_on < d1))
      and (nullif(p->>'jobRef', '') is null or x.job_ref = p->>'jobRef')
      and (coalesce((p->>'unappliedDeposits')::boolean, false) = false or (x.kind = 'deposit' and x.doc_id is null and x.voided_at is null))), '[]'::jsonb);
end $$;

-- ลูกหนี้คงค้าง ณ วันที่ p_as_of (อายุหนี้นับจากวันครบกำหนด ถ้าไม่มีนับจากวันที่เอกสาร)
create or replace function auprom_mt_demo.app_acct_receivables(p_as_of date default null) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('read'); asof date := coalesce(p_as_of, auprom_mt_demo._acct_today());
begin
  return coalesce((select jsonb_agg(rr order by rr->>'buyerName', rr->>'issueDate') from (
    select jsonb_build_object('docId', d.doc_id, 'docNo', d.doc_no, 'docType', d.doc_type, 'issueDate', d.issue_date, 'dueDate', d.due_date,
             'partyKind', d.party_kind, 'partyId', d.party_id, 'buyerName', coalesce(d.buyer->>'name', ''), 'jobNo', d.job_no, 'jobRef', d.job_ref,
             'plate', coalesce(d.vehicle->>'plate', ''), 'total', d.total, 'debited', (b->>'debited')::numeric, 'credited', (b->>'credited')::numeric,
             'settled', (b->>'settled')::numeric,
             'outstanding', (b->>'total')::numeric + (b->>'debited')::numeric - (b->>'credited')::numeric - (b->>'settled')::numeric,
             'days', asof - coalesce(d.due_date, d.issue_date)) as rr
      from auprom_mt_demo.acct_documents d cross join lateral (select auprom_mt_demo._acct_balance(g, d.doc_id) as b) bb
     where d.garage_id = g and d.status = 'issued' and auprom_mt_demo._acct_is_receivable(d)
       and d.issue_date <= asof) q
    where (rr->>'outstanding')::numeric > 0), '[]'::jsonb);
end $$;

-- ── ภาษีซื้อ ──
create or replace function auprom_mt_demo._acct_purchase_json(r auprom_mt_demo.acct_purchases) returns jsonb
language sql stable set search_path = pg_catalog, auprom_mt_demo as $$
  select jsonb_build_object('purchaseId', r.purchase_id, 'supplierName', r.supplier_name, 'supplierTaxId', r.supplier_tax_id,
    'supplierBranch', r.supplier_branch, 'invoiceNo', r.invoice_no, 'invoiceDate', r.invoice_date, 'claimPeriod', r.claim_period,
    'description', r.description, 'base', r.base_amount, 'vat', r.vat_amount, 'total', r.total, 'createdByEmail', r.created_by_email,
    'lateClaim', ((substr(r.claim_period, 1, 4)::int * 12 + substr(r.claim_period, 6, 2)::int) - (extract(year from r.invoice_date)::int * 12 + extract(month from r.invoice_date)::int)) > 6
                 or auprom_mt_demo._acct_months_since(r.invoice_date, auprom_mt_demo._acct_today()) > 6,
    'voucherId', (select v.voucher_id from auprom_mt_demo.acct_vouchers v where v.garage_id = r.garage_id and v.purchase_id = r.purchase_id and v.voided_at is null order by v.created_at desc limit 1),
    'voucherNo', (select v.doc_no from auprom_mt_demo.acct_vouchers v where v.garage_id = r.garage_id and v.purchase_id = r.purchase_id and v.voided_at is null order by v.created_at desc limit 1),
    'createdAt', auprom_mt_demo._iso(r.created_at), 'voidedAt', auprom_mt_demo._iso(r.voided_at), 'voidReason', r.void_reason)
$$;

create or replace function auprom_mt_demo.app_acct_add_purchase(p jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('issue'); s jsonb := auprom_mt_demo._acct_settings_json(g); r auprom_mt_demo.acct_purchases;
        idate date := nullif(p->>'invoiceDate', '')::date; per text := coalesce(nullif(p->>'claimPeriod', ''), to_char(idate, 'YYYY-MM'));
        base numeric := round(coalesce(nullif(p->>'base', '')::numeric, -1), 2); vat numeric := round(coalesce(nullif(p->>'vat', '')::numeric, -1), 2);
        months int;
begin
  if not (s->>'vatRegistered')::boolean then raise exception 'อู่ที่ไม่ได้จด VAT ไม่มีภาษีซื้อให้บันทึก' using errcode = '42501'; end if;
  if idate is null then raise exception 'ใส่วันที่ใบกำกับภาษีซื้อ'; end if;
  if idate > auprom_mt_demo._acct_today() then raise exception 'วันที่ใบกำกับภาษีต้องไม่เป็นวันในอนาคต'; end if;
  if btrim(coalesce(p->>'supplierName', '')) = '' or btrim(coalesce(p->>'invoiceNo', '')) = '' then raise exception 'ใส่ชื่อผู้ขายและเลขที่ใบกำกับภาษี'; end if;
  if base < 0 or vat < 0 then raise exception 'ใส่มูลค่าก่อน VAT และ VAT'; end if;
  if per !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'งวดภาษีต้องเป็น YYYY-MM'; end if;
  months := (substr(per, 1, 4)::int * 12 + substr(per, 6, 2)::int) - (extract(year from idate)::int * 12 + extract(month from idate)::int);
  if months < 0 then raise exception 'งวดที่ขอใช้ภาษีซื้อต้องไม่ก่อนเดือนของใบกำกับภาษี'; end if;
  -- เกิน 6 เดือน: บันทึกได้ แต่เตือน (เจ้าของกำหนด 12 ธ.ค. 2026) — ธง lateClaim ในผลลัพธ์/รายการ
  insert into auprom_mt_demo.acct_purchases (garage_id, supplier_name, supplier_tax_id, supplier_branch, invoice_no, invoice_date, claim_period, description,
         base_amount, vat_amount, total, created_by, created_by_email)
  values (g, btrim(p->>'supplierName'), auprom_mt_demo._acct_check_tax_id(p->>'supplierTaxId', 'ผู้ขาย'), left(btrim(coalesce(p->>'supplierBranch', '')), 40),
          btrim(p->>'invoiceNo'), idate, per, left(btrim(coalesce(p->>'description', '')), 500), base, vat, base + vat,
          auprom_mt_demo.current_user_id(), auprom_mt_demo._acct_me_email())
  returning * into r;
  return auprom_mt_demo._acct_purchase_json(r) || jsonb_build_object('lateClaim', months > 6 or auprom_mt_demo._acct_months_since(idate, auprom_mt_demo._acct_today()) > 6);
exception when unique_violation then
  raise exception 'ใบกำกับภาษีซื้อเลขนี้ของผู้ขายรายนี้บันทึกไว้แล้ว';
end $$;

create or replace function auprom_mt_demo.app_acct_void_purchase(p_purchase uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('issue'); r auprom_mt_demo.acct_purchases;
begin
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'ใส่เหตุผลการยกเลิก'; end if;
  update auprom_mt_demo.acct_purchases set voided_at = now(), voided_by_email = auprom_mt_demo._acct_me_email(), void_reason = left(btrim(p_reason), 500)
   where garage_id = g and purchase_id = p_purchase and voided_at is null returning * into r;
  if not found then raise exception 'ไม่พบรายการ หรือยกเลิกไปแล้ว'; end if;
  return auprom_mt_demo._acct_purchase_json(r);
end $$;

create or replace function auprom_mt_demo.app_acct_purchases(p_period text default null) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('read');
begin
  return coalesce((select jsonb_agg(auprom_mt_demo._acct_purchase_json(r) order by r.invoice_date, r.created_at) from auprom_mt_demo.acct_purchases r
    where r.garage_id = g and (nullif(p_period, '') is null or r.claim_period = p_period)), '[]'::jsonb);
end $$;

-- ── ลายเซ็น ──
-- sha256 ของเนื้อหา ณ ปัจจุบัน: เอกสาร = content_hash ตอนออก (แก้ไม่ได้) ; ใบงาน = ข้อมูลรับรถ/ส่งมอบที่ลูกค้ายืนยัน (ไม่รวมรูป/สถานะ)
create or replace function auprom_mt_demo._acct_target_hash(g uuid, p_kind text, p_id text) returns text
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare h text; jb auprom_mt_demo.jobs; v auprom_mt_demo.vehicles; c jsonb;
begin
  if p_kind = 'document' then
    select content_hash into h from auprom_mt_demo.acct_documents where garage_id = g and doc_id::text = p_id and status = 'issued';
    return h;
  end if;
  select * into jb from auprom_mt_demo.jobs j where j.garage_id = g and (j.legacy_id = p_id or j.job_id::text = p_id) limit 1;
  if not found then return null; end if;
  if not auprom_mt_demo.has_job_read(g, jb.branch_id, jb.job_id) then return null; end if;
  select * into v from auprom_mt_demo.vehicles where garage_id = g and vehicle_id = jb.vehicle_id;
  c := jsonb_build_object('kind', p_kind, 'jobNo', jb.job_no, 'plate', jb.plate, 'mileage', jb.mileage,
         'vehicle', jsonb_build_object('brand', coalesce(v.brand, ''), 'model', coalesce(v.model, ''), 'color', coalesce(v.color, ''), 'vin', coalesce(v.vin, '')),
         'customer', (select jsonb_build_object('name', cu.name, 'phone', cu.phone) from auprom_mt_demo.customers cu where cu.garage_id = g and cu.customer_id = jb.customer_id),
         'damages', coalesce((select jsonb_agg(jsonb_build_object('area', d.area, 'areaCustom', d.area_custom, 'description', d.description) order by d.position)
                              from auprom_mt_demo.job_damages d where d.garage_id = g and d.job_id = jb.job_id), '[]'::jsonb));
  if p_kind = 'job_intake' then
    c := c || jsonb_build_object('intake', jb.intake, 'notes', jb.notes, 'promisedAt', jb.promised_at);
  else
    c := c || jsonb_build_object(
      'work', coalesce((select jsonb_agg(w.text order by w.position) from auprom_mt_demo.job_work_lines w where w.garage_id = g and w.job_id = jb.job_id), '[]'::jsonb),
      'parts', coalesce((select jsonb_agg(jsonb_build_object('name', pl.name, 'list', pl.list, 'kind', pl.kind) order by pl.list, pl.position)
                         from auprom_mt_demo.job_part_lines pl where pl.garage_id = g and pl.job_id = jb.job_id), '[]'::jsonb),
      'deliveredAt', jb.delivered_at);
  end if;
  return auprom_mt_demo._acct_sha(c);
end $$;

create or replace function auprom_mt_demo.app_acct_sign(p jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('issue'); k text := coalesce(p->>'targetKind', ''); tid text := btrim(coalesce(p->>'targetId', '')); h text;
        r auprom_mt_demo.acct_signatures;
begin
  if k not in ('document','job_intake','job_handover') then raise exception 'ประเภทเอกสารที่เซ็นไม่ถูกต้อง'; end if;
  if coalesce(p->>'signerRole', '') not in ('customer','staff') then raise exception 'เลือกผู้เซ็น (ลูกค้า/พนักงาน)'; end if;
  if btrim(coalesce(p->>'signerName', '')) = '' then raise exception 'ใส่ชื่อผู้เซ็น'; end if;
  if coalesce(p->>'imageData', '') <> '' and (coalesce(p->>'imageData', '') not like 'data:image/png;base64,%' or length(p->>'imageData') > 400000) then raise exception 'รูปลายเซ็นไม่ถูกต้องหรือใหญ่เกิน'; end if;
  h := auprom_mt_demo._acct_target_hash(g, k, tid);
  if h is null then raise exception 'ไม่พบเอกสารที่จะเซ็น (หรือถูกยกเลิกแล้ว)'; end if;
  insert into auprom_mt_demo.acct_signatures (garage_id, target_kind, target_id, signer_role, signer_name, image_data, content_hash, recorded_by, recorded_by_email)
  values (g, k, tid, p->>'signerRole', left(btrim(p->>'signerName'), 200), p->>'imageData', h, auprom_mt_demo.current_user_id(), auprom_mt_demo._acct_me_email())
  returning * into r;
  return jsonb_build_object('signatureId', r.signature_id, 'contentHash', r.content_hash, 'signedAt', auprom_mt_demo._iso(r.signed_at), 'valid', true);
end $$;

-- ลายเซ็นของเอกสาร/ใบงาน + valid = เนื้อหายังตรงกับตอนเซ็น (แก้แล้วต้องเซ็นใหม่)
create or replace function auprom_mt_demo.app_acct_signatures(p_kind text, p_id text) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('read'); h text := auprom_mt_demo._acct_target_hash(g, p_kind, p_id);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('signatureId', s.signature_id, 'signerRole', s.signer_role, 'signerName', s.signer_name,
           'imageData', s.image_data, 'contentHash', s.content_hash, 'currentHash', h, 'valid', h is not null and s.content_hash = h,
           'signedAt', auprom_mt_demo._iso(s.signed_at), 'recordedByEmail', s.recorded_by_email) order by s.signed_at)
    from auprom_mt_demo.acct_signatures s where s.garage_id = g and s.target_kind = p_kind and s.target_id = p_id), '[]'::jsonb);
end $$;

-- ── ใบสำคัญจ่าย ──
create or replace function auprom_mt_demo._acct_voucher_json(v auprom_mt_demo.acct_vouchers) returns jsonb
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select jsonb_build_object('voucherId', v.voucher_id, 'docNo', v.doc_no, 'issueDate', v.issue_date,
    'status', case when v.voided_at is null then 'issued' else 'cancelled' end,
    'payer', v.payer, 'payee', v.payee, 'lines', v.lines, 'total', v.total, 'vat', v.vat_amount, 'method', v.method, 'reference', v.reference,
    'whtRate', v.wht_rate, 'whtBase', v.wht_base, 'whtAmount', v.wht_amount, 'netPaid', v.net_paid, 'note', v.note,
    'purchaseId', v.purchase_id,
    'purchaseInvoiceNo', (select r.invoice_no from auprom_mt_demo.acct_purchases r where r.garage_id = v.garage_id and r.purchase_id = v.purchase_id),
    'purchaseSupplier', (select r.supplier_name from auprom_mt_demo.acct_purchases r where r.garage_id = v.garage_id and r.purchase_id = v.purchase_id),
    'contentHash', v.content_hash, 'createdByEmail', v.created_by_email, 'createdAt', auprom_mt_demo._iso(v.created_at),
    'voidedAt', auprom_mt_demo._iso(v.voided_at), 'voidedByEmail', v.voided_by_email, 'voidReason', v.void_reason,
    'signedRoles', coalesce((select jsonb_agg(distinct s.signer_role) from auprom_mt_demo.acct_voucher_signatures s
                              where s.garage_id = v.garage_id and s.voucher_id = v.voucher_id), '[]'::jsonb))
$$;

-- p = {payee:{name,address?,taxId?}, lines:[{name, amount}], vat? (VAT ที่รวมอยู่ในยอดรวม), method:'cash'|'transfer'|'cheque', reference?,
--      withWht?, whtRate? (ค่าเริ่มต้น = ตั้งค่าอู่ 3%), note?, purchaseId?, issueDate? (ไม่เกินวันนี้)}
-- หัก ณ ที่จ่าย = ฐานก่อน VAT × อัตรา ; จ่ายสุทธิ = ยอดรวม − ภาษีหัก ณ ที่จ่าย
create or replace function auprom_mt_demo.app_acct_issue_voucher(p jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
#variable_conflict use_variable
declare
  g uuid := auprom_mt_demo._acct_guard('issue'); s jsonb := auprom_mt_demo._acct_settings_json(g);
  d date := coalesce(nullif(p->>'issueDate', '')::date, auprom_mt_demo._acct_today());
  l jsonb; out_lines jsonb := '[]'::jsonb; nm text; amt numeric; total numeric := 0; vat numeric := round(coalesce(nullif(p->>'vat', '')::numeric, 0), 2);
  m text := coalesce(p->>'method', ''); rate numeric := 0; wbase numeric := 0; wamt numeric := 0;
  payee jsonb; payer jsonb; purchase_id uuid := nullif(p->>'purchaseId', '')::uuid;
  fmt jsonb; per text; pkey text; n int; dno text; vid uuid := gen_random_uuid(); content jsonb; v auprom_mt_demo.acct_vouchers;
begin
  if m not in ('cash','transfer','cheque') then raise exception 'เลือกวิธีจ่ายเงิน (เงินสด / โอน / เช็ค)'; end if;
  if d > auprom_mt_demo._acct_today() then raise exception 'วันที่ใบสำคัญจ่ายต้องไม่เป็นวันในอนาคต'; end if;
  if d < auprom_mt_demo._acct_today() - 400 then raise exception 'วันที่ใบสำคัญจ่ายย้อนหลังเกินไป'; end if;
  if btrim(coalesce(p->'payee'->>'name', '')) = '' then raise exception 'ใส่ชื่อผู้รับเงิน'; end if;
  payee := jsonb_build_object('name', left(btrim(p->'payee'->>'name'), 200), 'address', left(btrim(coalesce(p->'payee'->>'address', '')), 300),
                              'taxId', auprom_mt_demo._acct_check_tax_id(p->'payee'->>'taxId', 'ผู้รับเงิน'));
  if jsonb_typeof(p->'lines') is distinct from 'array' or jsonb_array_length(p->'lines') = 0 then raise exception 'ต้องมีรายการอย่างน้อย 1 รายการ'; end if;
  if jsonb_array_length(p->'lines') > 100 then raise exception 'รายการเกิน 100 บรรทัด'; end if;
  for l in select value from jsonb_array_elements(p->'lines') loop
    nm := btrim(coalesce(l->>'name', ''));
    if nm = '' then raise exception 'รายการต้องมีคำอธิบาย'; end if;
    amt := round(coalesce(nullif(l->>'amount', '')::numeric, 0), 2);
    if amt <= 0 or amt > 100000000 then raise exception 'จำนวนเงินของรายการต้องมากกว่า 0'; end if;
    total := total + amt;
    out_lines := out_lines || jsonb_build_object('name', left(nm, 300), 'amount', amt);
  end loop;
  if vat < 0 or vat >= total then raise exception 'VAT ที่รวมอยู่ในยอดต้องน้อยกว่ายอดรวม'; end if;
  if coalesce((p->>'withWht')::boolean, false) then
    rate := coalesce(nullif(p->>'whtRate', '')::numeric, (s->>'whtDefaultRate')::numeric, 3);
    if rate <= 0 or rate > 15 then raise exception 'อัตราหัก ณ ที่จ่ายต้องอยู่ระหว่าง 0–15%%'; end if;
    wbase := total - vat;
    wamt := round(wbase * rate / 100, 2);
  end if;
  if purchase_id is not null then
    perform 1 from auprom_mt_demo.acct_purchases r where r.garage_id = g and r.purchase_id = purchase_id and r.voided_at is null;
    if not found then raise exception 'ไม่พบรายการภาษีซื้อที่จะผูก (หรือถูกยกเลิกแล้ว)'; end if;
  end if;
  payer := jsonb_build_object('name', coalesce(nullif(s->>'legalName', ''), s->>'garageName'), 'address', coalesce(nullif(s->>'address', ''), s->>'garageAddress'),
                              'taxId', s->>'taxId', 'branchKind', s->>'branchKind', 'branchNo', s->>'branchNo',
                              'phone', coalesce(nullif(s->>'phone', ''), s->>'garagePhone'));
  fmt := s->'docFormats';
  per := coalesce(fmt->'payment_voucher'->>'period', 'month');
  pkey := auprom_mt_demo._acct_period_key(per, fmt->>'yearStyle', d);
  insert into auprom_mt_demo.acct_counters as c (garage_id, doc_type, period_key, last_number) values (g, 'payment_voucher', pkey, 1)
  on conflict (garage_id, doc_type, period_key) do update set last_number = c.last_number + 1
  returning last_number into n;
  dno := (fmt->'payment_voucher'->>'prefix') || pkey || '-' || lpad(n::text, greatest((fmt->>'width')::int, length(n::text)), '0');
  content := jsonb_build_object('docNo', dno, 'issueDate', d, 'payer', payer, 'payee', payee, 'lines', out_lines, 'total', total, 'vat', vat,
    'method', m, 'reference', left(btrim(coalesce(p->>'reference', '')), 120), 'whtRate', rate, 'whtBase', wbase, 'whtAmount', wamt,
    'netPaid', total - wamt, 'note', left(btrim(coalesce(p->>'note', '')), 500), 'purchaseId', purchase_id);
  insert into auprom_mt_demo.acct_vouchers (garage_id, voucher_id, doc_no, period_key, seq, issue_date, payer, payee, lines, total, vat_amount, method, reference,
         wht_rate, wht_base, wht_amount, net_paid, note, purchase_id, content_hash, created_by, created_by_email)
  values (g, vid, dno, pkey, n, d, payer, payee, out_lines, total, vat, m, left(btrim(coalesce(p->>'reference', '')), 120),
          rate, wbase, wamt, total - wamt, left(btrim(coalesce(p->>'note', '')), 500), purchase_id, auprom_mt_demo._acct_sha(content),
          auprom_mt_demo.current_user_id(), auprom_mt_demo._acct_me_email())
  returning * into v;
  return auprom_mt_demo._acct_voucher_json(v);
end $$;

create or replace function auprom_mt_demo.app_acct_void_voucher(p_voucher uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('issue'); v auprom_mt_demo.acct_vouchers;
begin
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'ใส่เหตุผลการยกเลิก'; end if;
  update auprom_mt_demo.acct_vouchers set voided_at = now(), voided_by_email = auprom_mt_demo._acct_me_email(), void_reason = left(btrim(p_reason), 500)
   where garage_id = g and voucher_id = p_voucher and voided_at is null returning * into v;
  if not found then raise exception 'ไม่พบใบสำคัญจ่าย หรือยกเลิกไปแล้ว'; end if;
  return auprom_mt_demo._acct_voucher_json(v);
end $$;

create or replace function auprom_mt_demo.app_acct_vouchers(p_period text default null) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('read');
begin
  if nullif(p_period, '') is not null and p_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'งวดต้องเป็น YYYY-MM'; end if;
  return coalesce((select jsonb_agg(auprom_mt_demo._acct_voucher_json(v) order by v.issue_date desc, v.created_at desc) from auprom_mt_demo.acct_vouchers v
    where v.garage_id = g and (nullif(p_period, '') is null or to_char(v.issue_date, 'YYYY-MM') = p_period)), '[]'::jsonb);
end $$;

create or replace function auprom_mt_demo._acct_voucher_signatures(g uuid, p_voucher uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select coalesce((select jsonb_agg(jsonb_build_object('signatureId', s.signature_id, 'signerRole', s.signer_role, 'signerName', s.signer_name,
           'imageData', s.image_data, 'contentHash', s.content_hash, 'valid', s.content_hash = v.content_hash,
           'signedAt', auprom_mt_demo._iso(s.signed_at), 'recordedByEmail', s.recorded_by_email) order by s.signed_at)
    from auprom_mt_demo.acct_voucher_signatures s join auprom_mt_demo.acct_vouchers v on v.garage_id = s.garage_id and v.voucher_id = s.voucher_id
    where s.garage_id = g and s.voucher_id = p_voucher), '[]'::jsonb)
$$;

create or replace function auprom_mt_demo.app_acct_voucher(p_voucher uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('read'); v auprom_mt_demo.acct_vouchers;
begin
  select * into v from auprom_mt_demo.acct_vouchers where garage_id = g and voucher_id = p_voucher;
  if not found then raise exception 'ไม่พบใบสำคัญจ่าย'; end if;
  return auprom_mt_demo._acct_voucher_json(v) || jsonb_build_object('signatures', auprom_mt_demo._acct_voucher_signatures(g, p_voucher));
end $$;

-- p = {voucherId, signerRole:'payer'|'payee'|'approver', signerName, imageData}  (เซ็นได้เฉพาะใบที่ยังไม่ยกเลิก)
create or replace function auprom_mt_demo.app_acct_sign_voucher(p jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo._acct_guard('issue'); v auprom_mt_demo.acct_vouchers; r auprom_mt_demo.acct_voucher_signatures;
begin
  if coalesce(p->>'signerRole', '') not in ('payer','payee','approver') then raise exception 'เลือกผู้เซ็น (ผู้จ่ายเงิน/ผู้รับเงิน/ผู้อนุมัติ)'; end if;
  if btrim(coalesce(p->>'signerName', '')) = '' then raise exception 'ใส่ชื่อผู้เซ็น'; end if;
  if coalesce(p->>'imageData', '') <> '' and (coalesce(p->>'imageData', '') not like 'data:image/png;base64,%' or length(p->>'imageData') > 400000) then raise exception 'รูปลายเซ็นไม่ถูกต้องหรือใหญ่เกิน'; end if;
  select * into v from auprom_mt_demo.acct_vouchers where garage_id = g and voucher_id = nullif(p->>'voucherId', '')::uuid and voided_at is null;
  if not found then raise exception 'ไม่พบใบสำคัญจ่ายที่จะเซ็น (หรือถูกยกเลิกแล้ว)'; end if;
  insert into auprom_mt_demo.acct_voucher_signatures (garage_id, voucher_id, signer_role, signer_name, image_data, content_hash, recorded_by, recorded_by_email)
  values (g, v.voucher_id, p->>'signerRole', left(btrim(p->>'signerName'), 200), p->>'imageData', v.content_hash, auprom_mt_demo.current_user_id(), auprom_mt_demo._acct_me_email())
  returning * into r;
  return jsonb_build_object('signatureId', r.signature_id, 'contentHash', r.content_hash, 'signedAt', auprom_mt_demo._iso(r.signed_at), 'valid', true);
end $$;

-- ───────── ประวัติการแก้ไข (history) ─────────
-- app_append_history: บันทึกรายการประวัติ 1 รายการของอู่ที่เลือก (ผู้ใช้ที่บันทึกใบงานนั้นได้ — รวมช่าง/ผู้รับเหมาเฉพาะใบที่เห็น)
--   อีเมลผู้แก้ถูกตั้งจากบัญชีที่ล็อกอินอยู่เสมอ (ไม่เชื่อค่าที่ส่งมา) ; id เดิมซ้ำ = ไม่เพิ่มซ้ำ
-- app_read_history: อ่านประวัติช่วงเวลา — ผู้ใช้ทั่วไปเห็นทั้งอู่ ช่าง/ผู้รับเหมาเห็นเฉพาะใบงานที่มอบหมาย (RLS ของ job_history ใช้กับการอ่านตรง ฟังก์ชันนี้ใช้ has_job_read แบบเดียวกัน)
create or replace function auprom_mt_demo.app_append_history(p_entry jsonb) returns text
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
#variable_conflict use_column
declare
  g uuid := auprom_mt_demo.active_garage_id();
  me uuid := auprom_mt_demo.current_user_id();
  lid text; eid text; jid uuid; b uuid; who text; act jsonb; ch jsonb;
begin
  if g is null then raise exception 'ยังไม่ได้เลือกอู่' using errcode = '42501'; end if;
  if jsonb_typeof(p_entry) is distinct from 'object' then raise exception 'รายการประวัติไม่ถูกต้อง'; end if;
  perform 1 from auprom_mt_demo.garages where garage_id = g and status = 'active';
  if not found then raise exception 'ไม่มีสิทธิ์บันทึกประวัติของอู่นี้' using errcode = '42501'; end if;
  lid := btrim(coalesce(p_entry ->> 'jobId', ''));
  eid := nullif(btrim(coalesce(p_entry ->> 'id', '')), '');
  if lid = '' or eid is null then raise exception 'รายการประวัติต้องมี id และ jobId'; end if;
  select job_id, branch_id into jid, b from auprom_mt_demo.jobs where garage_id = g and legacy_id = lid;
  if jid is not null then
    if not auprom_mt_demo.has_job_read(g, b, jid)
       or not auprom_mt_demo.has_access(g, b, '{owner,manager,creator,accountant,advisor,qc_inspector,mechanic,contractor}'::text[]) then
      raise exception 'ไม่มีสิทธิ์บันทึกประวัติใบงานนี้' using errcode = '42501';
    end if;
  else
    -- ใบงานถูกลบแล้ว/ยังไม่มี: เฉพาะบทบาทที่แก้ทั้งอู่ได้
    select branch_id into b from auprom_mt_demo.branches where garage_id = g and is_main;
    if b is null or not auprom_mt_demo.has_access(g, b, '{owner,manager,creator,accountant,advisor,qc_inspector}'::text[]) then
      raise exception 'ไม่มีสิทธิ์บันทึกประวัติใบงานนี้' using errcode = '42501';
    end if;
  end if;
  select email into who from auprom_mt_demo.app_users where user_id = me;
  act := case when jsonb_typeof(p_entry -> 'actor') = 'object' then p_entry -> 'actor' else '{}'::jsonb end;
  act := act || jsonb_build_object('email', coalesce(who, ''));
  ch := case when jsonb_typeof(p_entry -> 'changes') = 'array' then p_entry -> 'changes' else '[]'::jsonb end;
  insert into auprom_mt_demo.job_history (garage_id, legacy_id, branch_id, job_id, job_legacy_id, job_no, plate, action, actor, advisor, crew, created_by_name, changes, at)
  values (g, eid, b, jid, lid, left(auprom_mt_demo._t(p_entry, 'jobNumber'), 40), left(auprom_mt_demo._t(p_entry, 'plate'), 40),
          left(auprom_mt_demo._t(p_entry, 'action'), 20), act, left(auprom_mt_demo._t(p_entry, 'advisor'), 80), auprom_mt_demo._strs(p_entry -> 'crew'),
          left(auprom_mt_demo._t(p_entry, 'createdByName'), 80), ch, coalesce(auprom_mt_demo._ts(p_entry ->> 'at'), now()))
  on conflict (garage_id, legacy_id) where legacy_id is not null do nothing;
  return eid;
end $$;

create or replace function auprom_mt_demo.app_read_history(p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid := auprom_mt_demo.active_garage_id();
begin
  if g is null then raise exception 'ยังไม่ได้เลือกอู่' using errcode = '42501'; end if;
  if not auprom_mt_demo.has_access(g, null, '{owner,manager,creator,accountant,advisor,qc_inspector,viewer,mechanic,contractor}'::text[]) then
    raise exception 'ไม่มีสิทธิ์ดูประวัติของอู่นี้' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', coalesce(h.legacy_id, h.entry_id::text),
             'at', auprom_mt_demo._iso(h.at),
             'jobId', coalesce(nullif(h.job_legacy_id, ''), j.legacy_id, ''),
             'jobNumber', h.job_no, 'plate', h.plate, 'advisor', h.advisor, 'crew', to_jsonb(h.crew),
             'createdByName', h.created_by_name, 'actor', h.actor, 'action', h.action, 'changes', h.changes) order by h.at desc)
    from (select * from auprom_mt_demo.job_history
           where garage_id = g and at >= p_from and at < p_to
           order by at desc limit 5000) h
    left join auprom_mt_demo.jobs j on j.garage_id = h.garage_id and j.job_id = h.job_id
    where auprom_mt_demo.has_access(g, h.branch_id, '{owner,manager,creator,accountant,advisor,qc_inspector,viewer}'::text[])
       or (h.job_id is not null and auprom_mt_demo.has_job_read(g, h.branch_id, h.job_id))
  ), '[]'::jsonb);
end $$;

-- ───────── คอนโซลผู้ดูแลแพลตฟอร์ม: ฟังก์ชัน (เว็บ Developer แยก) ─────────
-- ทุกฟังก์ชัน platform_* : security definer, ตรวจ is_platform_admin() ของผู้เรียก (จาก claims) ก่อนทำอะไร,
-- บันทึก platform_audit ทุกครั้งที่เปลี่ยนข้อมูลหรือดึงข้อมูลทั้งอู่ออก ; ผู้ใช้ทั่วไป/เจ้าของอู่เรียกแล้วถูกปฏิเสธ (42501)
create or replace function auprom_mt_demo._platform_guard() returns uuid
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare uid uuid := auprom_mt_demo.current_user_id();
begin
  if uid is null or not auprom_mt_demo.is_platform_admin() then
    raise exception 'เฉพาะผู้ดูแลแพลตฟอร์ม (คอนโซล Developer)' using errcode = '42501';
  end if;
  return uid;
end $$;

-- โหมดกู้คืนจากคอนโซล: เปิดได้เฉพาะในธุรกรรมของ platform_restore_snapshot (ค่า = garage id) และผู้เรียกต้องเป็นผู้ดูแลแพลตฟอร์ม
create or replace function auprom_mt_demo._platform_restoring(g uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
  select g is not null
     and coalesce(current_setting('auprom_mt_demo.platform_restore', true), '') = g::text
     and auprom_mt_demo.is_platform_admin()
$$;

create or replace function auprom_mt_demo._platform_log(p_action text, p_garage uuid, p_detail jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare uid uuid := auprom_mt_demo.current_user_id();
begin
  insert into auprom_mt_demo.platform_audit (actor_user_id, actor_email, action, garage_id, garage_slug, detail, ip)
  values (uid,
          coalesce((select email from auprom_mt_demo.app_users where user_id = uid), ''),
          left(btrim(p_action), 80),
          p_garage,
          coalesce((select slug from auprom_mt_demo.garages where garage_id = p_garage), ''),
          coalesce(p_detail, '{}'::jsonb),
          left(coalesce(current_setting('app.client_ip', true), ''), 64));
end $$;

-- บันทึกการกระทำที่เกิดนอกฐานข้อมูลนี้ (เช่น ล็อกอินคอนโซล, แก้ชื่อเครื่อง) — ผู้ดูแลเท่านั้น
create or replace function auprom_mt_demo.platform_log(p_action text, p_garage uuid default null, p_detail jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
begin
  perform auprom_mt_demo._platform_guard();
  if coalesce(btrim(p_action), '') = '' then raise exception 'ต้องระบุการกระทำ'; end if;
  perform auprom_mt_demo._platform_log('console.' || left(btrim(p_action), 60), p_garage, p_detail);
end $$;

-- รายชื่ออู่ทั้งหมด + สถิติ (นับเท่านั้น ไม่มีข้อมูลลูกค้า)
create or replace function auprom_mt_demo.platform_garage_stats()
returns table (garage_id uuid, slug text, name text, status text, phone text, address text, tax_id text, owner_email text,
               created_at timestamptz, updated_at timestamptz, jobs bigint, customers bigint, staff bigint, members bigint,
               branches bigint, photos bigint, media_files bigint, media_bytes bigint, history bigint, snapshots bigint,
               last_activity timestamptz, from_legacy boolean)
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
begin
  perform auprom_mt_demo._platform_guard();
  return query
  select ga.garage_id, ga.slug, ga.name, ga.status, ga.phone, ga.address, ga.tax_id, u.email, ga.created_at, ga.updated_at,
         (select count(*) from auprom_mt_demo.jobs x where x.garage_id = ga.garage_id),
         (select count(*) from auprom_mt_demo.customers x where x.garage_id = ga.garage_id),
         (select count(*) from auprom_mt_demo.staff x where x.garage_id = ga.garage_id and x.active),
         (select count(*) from auprom_mt_demo.memberships x where x.garage_id = ga.garage_id and x.active),
         (select count(*) from auprom_mt_demo.branches x where x.garage_id = ga.garage_id),
         (select count(*) from auprom_mt_demo.job_photos x where x.garage_id = ga.garage_id),
         (select count(*) from auprom_mt_demo.media x where x.garage_id = ga.garage_id),
         (select coalesce(sum(x.bytes), 0)::bigint from auprom_mt_demo.media x where x.garage_id = ga.garage_id),
         (select count(*) from auprom_mt_demo.job_history x where x.garage_id = ga.garage_id),
         (select count(*) from auprom_mt_demo.platform_snapshots x where x.garage_id = ga.garage_id),
         greatest(ga.updated_at,
                  (select max(x.updated_at) from auprom_mt_demo.jobs x where x.garage_id = ga.garage_id),
                  (select max(x.at) from auprom_mt_demo.job_history x where x.garage_id = ga.garage_id)),
         ga.legacy_owner_key is not null
  from auprom_mt_demo.garages ga left join auprom_mt_demo.app_users u on u.user_id = ga.owner_user_id
  order by ga.created_at;
end $$;

create or replace function auprom_mt_demo.platform_create_garage(p_slug text, p_name text, p_owner_email text,
  p_branch_code text default 'HQ', p_branch_name text default 'สำนักงานใหญ่') returns uuid
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare g uuid; e text := lower(btrim(coalesce(p_owner_email, '')));
begin
  perform auprom_mt_demo._platform_guard();
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'อีเมลเจ้าของอู่ไม่ถูกต้อง'; end if;
  if coalesce(btrim(p_name), '') = '' then raise exception 'ต้องมีชื่ออู่'; end if;
  g := auprom_mt_demo.create_garage(lower(btrim(p_slug)), btrim(p_name), coalesce(nullif(btrim(p_branch_code), ''), 'HQ'),
                                 coalesce(nullif(btrim(p_branch_name), ''), 'สำนักงานใหญ่'), e);
  perform auprom_mt_demo._platform_log('garage.create', g, jsonb_build_object('slug', lower(btrim(p_slug)), 'name', btrim(p_name), 'owner', e));
  return g;
end $$;

create or replace function auprom_mt_demo.platform_update_garage(p_garage uuid, p_name text, p_slug text, p_phone text, p_address text, p_tax_id text) returns void
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare before jsonb; after jsonb;
begin
  perform auprom_mt_demo._platform_guard();
  select jsonb_build_object('name', name, 'slug', slug, 'phone', phone, 'address', address, 'tax_id', tax_id) into before
    from auprom_mt_demo.garages where garage_id = p_garage for update;
  if before is null then raise exception 'ไม่พบอู่'; end if;
  if coalesce(btrim(p_name), '') = '' then raise exception 'ต้องมีชื่ออู่'; end if;
  update auprom_mt_demo.garages
     set name = btrim(p_name), slug = lower(btrim(p_slug)), phone = btrim(coalesce(p_phone, '')),
         address = btrim(coalesce(p_address, '')), tax_id = btrim(coalesce(p_tax_id, ''))
   where garage_id = p_garage;
  select jsonb_build_object('name', name, 'slug', slug, 'phone', phone, 'address', address, 'tax_id', tax_id) into after
    from auprom_mt_demo.garages where garage_id = p_garage;
  if after is distinct from before then
    perform auprom_mt_demo._platform_log('garage.update', p_garage, jsonb_build_object('before', before, 'after', after));
  end if;
end $$;

create or replace function auprom_mt_demo.platform_photo_limits(p_garage uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare r record;
begin
  perform auprom_mt_demo._platform_guard();
  select photo_limit_doc, photo_limit_damage into r from auprom_mt_demo.garages where garage_id = p_garage;
  if not found then raise exception 'ไม่พบอู่'; end if;
  return jsonb_build_object('doc', r.photo_limit_doc, 'damage', r.photo_limit_damage);
end $$;

create or replace function auprom_mt_demo.platform_set_photo_limits(p_garage uuid, p_doc integer, p_damage integer) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare before jsonb;
begin
  perform auprom_mt_demo._platform_guard();
  if p_doc is null or p_damage is null or p_doc not between 1 and 500 or p_damage not between 1 and 500 then
    raise exception 'จำนวนรูปต้องเป็นเลข 1–500';
  end if;
  select jsonb_build_object('doc', photo_limit_doc, 'damage', photo_limit_damage) into before
    from auprom_mt_demo.garages where garage_id = p_garage for update;
  if before is null then raise exception 'ไม่พบอู่'; end if;
  update auprom_mt_demo.garages set photo_limit_doc = p_doc, photo_limit_damage = p_damage where garage_id = p_garage;
  perform auprom_mt_demo._platform_log('garage.photo_limits', p_garage,
            jsonb_build_object('before', before, 'after', jsonb_build_object('doc', p_doc, 'damage', p_damage)));
  return jsonb_build_object('doc', p_doc, 'damage', p_damage);
end $$;

create or replace function auprom_mt_demo.platform_list_branches(p_garage uuid)
returns table (branch_id uuid, code text, name text, is_main boolean, active boolean)
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
begin
  perform auprom_mt_demo._platform_guard();
  return query select b.branch_id, b.code, b.name, b.is_main, b.active from auprom_mt_demo.branches b
                where b.garage_id = p_garage order by b.is_main desc, b.code;
end $$;

create or replace function auprom_mt_demo.platform_list_members(p_garage uuid)
returns table (membership_id uuid, email text, display_name text, role text, branch_id uuid, branch_code text, active boolean,
               has_login boolean, disabled boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
begin
  perform auprom_mt_demo._platform_guard();
  return query
  select m.membership_id, u.email, u.display_name, m.role, m.branch_id, b.code, m.active, u.auth_user_id is not null, u.disabled_at is not null, m.created_at
    from auprom_mt_demo.memberships m
    join auprom_mt_demo.app_users u on u.user_id = m.user_id
    left join auprom_mt_demo.branches b on b.garage_id = m.garage_id and b.branch_id = m.branch_id
   where m.garage_id = p_garage
   order by m.role = 'owner' desc, u.email, m.role;
end $$;

-- เพิ่ม/เปลี่ยนบทบาท/เปิดปิดสมาชิกของอู่ใดก็ได้ (รวมเจ้าของอู่) — หนึ่งบัญชีหนึ่งบทบาทต่ออู่ ; อู่ต้องมีเจ้าของอย่างน้อยหนึ่งคน (trigger)
create or replace function auprom_mt_demo.platform_set_member(p_garage uuid, p_email text, p_role text, p_branch uuid default null, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare uid uuid; e text := lower(btrim(coalesce(p_email, ''))); mid uuid; before jsonb; br uuid := p_branch;
begin
  perform auprom_mt_demo._platform_guard();
  if not exists (select 1 from auprom_mt_demo.garages where garage_id = p_garage) then raise exception 'ไม่พบอู่'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'อีเมลไม่ถูกต้อง'; end if;
  if p_role is null or p_role not in ('owner','manager','creator','accountant','advisor','qc_inspector','mechanic','contractor','viewer') then
    raise exception 'บทบาทไม่ถูกต้อง';
  end if;
  if p_role = 'owner' then br := null; end if;
  if br is not null and not exists (select 1 from auprom_mt_demo.branches where garage_id = p_garage and branch_id = br) then
    raise exception 'ไม่พบสาขา';
  end if;
  insert into auprom_mt_demo.app_users (email) values (e) on conflict (email) do update set email = excluded.email returning user_id into uid;
  select membership_id, jsonb_build_object('role', role, 'branch_id', branch_id, 'active', active) into mid, before
    from auprom_mt_demo.memberships where garage_id = p_garage and user_id = uid order by role = 'owner' desc limit 1;
  if mid is null then
    insert into auprom_mt_demo.memberships (garage_id, user_id, role, branch_id, active, invited_by)
    values (p_garage, uid, p_role, br, coalesce(p_active, true), auprom_mt_demo.current_user_id()) returning membership_id into mid;
  else
    update auprom_mt_demo.memberships set role = p_role, branch_id = br, active = coalesce(p_active, true)
     where garage_id = p_garage and membership_id = mid;
    delete from auprom_mt_demo.memberships where garage_id = p_garage and user_id = uid and membership_id <> mid;
  end if;
  perform auprom_mt_demo._platform_log('member.set', p_garage, jsonb_build_object('email', e, 'before', before,
    'after', jsonb_build_object('role', p_role, 'branch_id', br, 'active', coalesce(p_active, true))));
  return mid;
end $$;

create or replace function auprom_mt_demo.platform_remove_member(p_garage uuid, p_email text) returns integer
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare uid uuid; n integer; e text := lower(btrim(coalesce(p_email, '')));
begin
  perform auprom_mt_demo._platform_guard();
  select user_id into uid from auprom_mt_demo.app_users where email = e;
  if uid is null then raise exception 'ไม่พบบัญชีนี้'; end if;
  delete from auprom_mt_demo.memberships where garage_id = p_garage and user_id = uid;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'บัญชีนี้ไม่ได้เป็นสมาชิกอู่นี้'; end if;
  perform auprom_mt_demo._platform_log('member.remove', p_garage, jsonb_build_object('email', e, 'rows', n));
  return n;
end $$;

-- รีเซ็ตการผูกบัญชี: ล้าง auth_user_id (ล็อกอินครั้งถัดไปผูกใหม่ตามอีเมลที่ยืนยันแล้ว) — ไม่แตะรหัสผ่าน ; ผู้ดูแลแพลตฟอร์มรีเซ็ตตัวเองไม่ได้
create or replace function auprom_mt_demo.platform_reset_user_link(p_email text) returns void
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare uid uuid; e text := lower(btrim(coalesce(p_email, '')));
begin
  perform auprom_mt_demo._platform_guard();
  select user_id into uid from auprom_mt_demo.app_users where email = e;
  if uid is null then raise exception 'ไม่พบบัญชีนี้'; end if;
  if exists (select 1 from auprom_mt_demo.platform_admins where user_id = uid) then
    raise exception 'บัญชีผู้ดูแลแพลตฟอร์มรีเซ็ตจากคอนโซลไม่ได้';
  end if;
  update auprom_mt_demo.app_users set auth_user_id = null where user_id = uid;
  perform auprom_mt_demo._platform_log('member.reset_link', null, jsonb_build_object('email', e));
end $$;

create or replace function auprom_mt_demo.platform_read_history(p_garage uuid, p_from timestamptz, p_to timestamptz, p_limit integer default 500) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
begin
  perform auprom_mt_demo._platform_guard();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', coalesce(h.legacy_id, h.entry_id::text), 'at', auprom_mt_demo._iso(h.at), 'jobNo', h.job_no,
                                        'plate', h.plate, 'action', h.action, 'actor', h.actor, 'changes', h.changes) order by h.at desc)
      from (select * from auprom_mt_demo.job_history x
             where x.garage_id = p_garage and x.at >= p_from and x.at < p_to
             order by x.at desc limit greatest(1, least(coalesce(p_limit, 500), 2000))) h), '[]'::jsonb);
end $$;

create or replace function auprom_mt_demo.platform_read_audit(p_garage uuid default null, p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
begin
  perform auprom_mt_demo._platform_guard();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', a.audit_id, 'at', auprom_mt_demo._iso(a.at), 'actor', a.actor_email, 'action', a.action,
                                        'garageId', a.garage_id, 'garageSlug', a.garage_slug, 'detail', a.detail, 'ip', a.ip) order by a.audit_id desc)
      from (select * from auprom_mt_demo.platform_audit x where p_garage is null or x.garage_id = p_garage
             order by x.audit_id desc limit greatest(1, least(coalesce(p_limit, 200), 1000))) a), '[]'::jsonb);
end $$;

create or replace function auprom_mt_demo.platform_list_admins()
returns table (email text, note text, granted_at timestamptz, has_login boolean)
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
begin
  perform auprom_mt_demo._platform_guard();
  return query select u.email, p.note, p.granted_at, u.auth_user_id is not null
                 from auprom_mt_demo.platform_admins p join auprom_mt_demo.app_users u on u.user_id = p.user_id order by p.granted_at;
end $$;

-- ส่งออกทั้งอู่ (รูปแบบ garage.json เดิมของแอป) — ผู้ดูแลอ่านได้ทุกอู่ ; บันทึก audit
create or replace function auprom_mt_demo.platform_export_garage(p_garage uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare doc jsonb;
begin
  perform auprom_mt_demo._platform_guard();
  if not exists (select 1 from auprom_mt_demo.garages where garage_id = p_garage) then raise exception 'ไม่พบอู่'; end if;
  doc := auprom_mt_demo.app_export_garage(p_garage);
  perform auprom_mt_demo._platform_log('garage.export', p_garage, jsonb_build_object('bytes', octet_length(doc::text)));
  return doc;
end $$;

create or replace function auprom_mt_demo.platform_snapshot_garage(p_garage uuid, p_note text default '') returns uuid
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare doc jsonb; sid uuid; n integer; uid uuid;
begin
  uid := auprom_mt_demo._platform_guard();
  if not exists (select 1 from auprom_mt_demo.garages where garage_id = p_garage) then raise exception 'ไม่พบอู่'; end if;
  doc := auprom_mt_demo.app_export_garage(p_garage);
  select coalesce(max(substring(name from '^ERP ([0-9]+)\.')::int * 100 + substring(name from '\.([0-9]+)$')::int), 100) + 1 into n
    from auprom_mt_demo.platform_snapshots where garage_id = p_garage and name ~ '^ERP [0-9]+\.[0-9]+$';
  insert into auprom_mt_demo.platform_snapshots (garage_id, name, note, doc, job_count, customer_count, bytes, created_by, created_by_email)
  values (p_garage, 'ERP ' || (n / 100) || '.' || lpad((n % 100)::text, 2, '0'), left(regexp_replace(btrim(coalesce(p_note, '')), '\s+', ' ', 'g'), 160), doc,
          coalesce(jsonb_array_length(doc -> 'jobs'), 0), coalesce(jsonb_array_length(doc -> 'customers'), 0), octet_length(doc::text),
          uid, coalesce((select email from auprom_mt_demo.app_users where user_id = uid), ''))
  returning snapshot_id into sid;
  -- เก็บล่าสุด 20 ชุดต่ออู่
  delete from auprom_mt_demo.platform_snapshots s where s.garage_id = p_garage and s.snapshot_id in (
    select x.snapshot_id from auprom_mt_demo.platform_snapshots x where x.garage_id = p_garage order by x.at desc offset 20);
  perform auprom_mt_demo._platform_log('snapshot.create', p_garage, jsonb_build_object('snapshot', sid, 'note', p_note));
  return sid;
end $$;

-- รหัสรูป (media:<id>) ที่ snapshot นี้อ้างอิง — ใช้กับการสำรองรูปแบบเพิ่มทีละส่วน (ไม่บันทึก audit เพราะไม่ใช่การดาวน์โหลดข้อมูล)
create or replace function auprom_mt_demo.platform_snapshot_media_refs(p_garage uuid, p_snapshot uuid) returns text[]
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare d jsonb;
begin
  perform auprom_mt_demo._platform_guard();
  select doc into d from auprom_mt_demo.platform_snapshots where garage_id = p_garage and snapshot_id = p_snapshot;
  if d is null then raise exception 'ไม่พบชุดสำรอง'; end if;
  return coalesce((select array_agg(distinct m[1] order by m[1]) from regexp_matches(d::text, 'media:([A-Za-z0-9_-]{8,64})', 'g') as m), '{}'::text[]);
end $$;

create or replace function auprom_mt_demo.platform_list_snapshots(p_garage uuid)
returns table (snapshot_id uuid, name text, note text, job_count integer, customer_count integer, bytes bigint, created_by_email text, at timestamptz)
language plpgsql stable security definer set search_path = pg_catalog, auprom_mt_demo as $$
begin
  perform auprom_mt_demo._platform_guard();
  return query select s.snapshot_id, s.name, s.note, s.job_count, s.customer_count, s.bytes, s.created_by_email, s.at
                 from auprom_mt_demo.platform_snapshots s where s.garage_id = p_garage order by s.at desc;
end $$;

create or replace function auprom_mt_demo.platform_get_snapshot(p_garage uuid, p_snapshot uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare doc jsonb;
begin
  perform auprom_mt_demo._platform_guard();
  select s.doc into doc from auprom_mt_demo.platform_snapshots s where s.garage_id = p_garage and s.snapshot_id = p_snapshot;
  if doc is null then raise exception 'ไม่พบชุดสำรองนี้'; end if;
  perform auprom_mt_demo._platform_log('snapshot.download', p_garage, jsonb_build_object('snapshot', p_snapshot));
  return doc;
end $$;

-- กู้คืนอู่จากชุดสำรอง: ต้องพิมพ์ slug ของอู่ยืนยัน ; สำรองสถานะปัจจุบันอัตโนมัติก่อนเขียนทับเสมอ
create or replace function auprom_mt_demo.platform_restore_snapshot(p_garage uuid, p_snapshot uuid, p_confirm_slug text) returns uuid
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare doc jsonb; s text; safety uuid; nm text;
begin
  perform auprom_mt_demo._platform_guard();
  select slug into s from auprom_mt_demo.garages where garage_id = p_garage;
  if s is null then raise exception 'ไม่พบอู่'; end if;
  if coalesce(btrim(p_confirm_slug), '') <> s then raise exception 'พิมพ์ slug ของอู่ยืนยันไม่ตรง'; end if;
  select x.doc, x.name into doc, nm from auprom_mt_demo.platform_snapshots x where x.garage_id = p_garage and x.snapshot_id = p_snapshot;
  if doc is null then raise exception 'ไม่พบชุดสำรองนี้'; end if;
  safety := auprom_mt_demo.platform_snapshot_garage(p_garage, 'อัตโนมัติก่อนกู้คืน ' || nm);
  perform set_config('auprom_mt_demo.platform_restore', p_garage::text, true);
  perform set_config('app.garage_id', p_garage::text, true);
  perform auprom_mt_demo.app_save_garage(doc, null);
  perform set_config('auprom_mt_demo.platform_restore', '', true);
  perform auprom_mt_demo._platform_log('snapshot.restore', p_garage, jsonb_build_object('snapshot', p_snapshot, 'name', nm, 'safety_snapshot', safety));
  return safety;
end $$;

-- ลบอู่ถาวร: ต้องระงับ (suspended/closed) ก่อน + พิมพ์ slug ยืนยัน ; อู่ที่ย้ายมาจากระบบจริง (legacy) ลบจากคอนโซลไม่ได้
create or replace function auprom_mt_demo.platform_delete_garage(p_garage uuid, p_confirm_slug text) returns void
language plpgsql security definer set search_path = pg_catalog, auprom_mt_demo as $$
declare gr record;
begin
  perform auprom_mt_demo._platform_guard();
  select * into gr from auprom_mt_demo.garages where garage_id = p_garage for update;
  if not found then raise exception 'ไม่พบอู่'; end if;
  if gr.legacy_owner_key is not null or exists (select 1 from auprom_mt_demo.import_batches where garage_id = p_garage) then
    raise exception 'อู่นี้ย้ายข้อมูลมาจากระบบจริง ลบจากคอนโซลไม่ได้ (ใช้ระงับแทน)';
  end if;
  if gr.status = 'active' then raise exception 'ต้องระงับอู่ก่อนลบ'; end if;
  if coalesce(btrim(p_confirm_slug), '') <> gr.slug then raise exception 'พิมพ์ slug ของอู่ยืนยันไม่ตรง'; end if;
  perform auprom_mt_demo._platform_log('garage.delete', p_garage, jsonb_build_object('slug', gr.slug, 'name', gr.name,
    'jobs', (select count(*) from auprom_mt_demo.jobs where garage_id = p_garage),
    'customers', (select count(*) from auprom_mt_demo.customers where garage_id = p_garage)));
  delete from auprom_mt_demo.garages where garage_id = p_garage;
end $$;

-- ───────── สิทธิ์ระดับ role ─────────
revoke all on schema auprom_mt_demo from public, anon;
revoke all on all tables in schema auprom_mt_demo from public, anon, auprom_demo_rls;
revoke all on all functions in schema auprom_mt_demo from public, anon, auprom_demo_rls;
grant usage on schema auprom_mt_demo to auprom_demo_rls, service_role;
grant select, insert, update, delete on all tables in schema auprom_mt_demo to auprom_demo_rls, service_role;
revoke insert, update, delete on auprom_mt_demo.audit_log, auprom_mt_demo.import_batches from auprom_demo_rls;
revoke insert, delete on auprom_mt_demo.garages, auprom_mt_demo.app_users from auprom_demo_rls;
revoke insert, update, delete on auprom_mt_demo.platform_admins from auprom_demo_rls;
revoke insert, update, delete on auprom_mt_demo.platform_audit, auprom_mt_demo.platform_snapshots from auprom_demo_rls;
revoke update on auprom_mt_demo.app_users from auprom_demo_rls;
revoke insert, update, delete on auprom_mt_demo.acct_settings, auprom_mt_demo.acct_parties, auprom_mt_demo.acct_counters, auprom_mt_demo.acct_documents,
  auprom_mt_demo.acct_payments, auprom_mt_demo.acct_purchases, auprom_mt_demo.acct_signatures, auprom_mt_demo.acct_deposit_tax,
  auprom_mt_demo.acct_vouchers, auprom_mt_demo.acct_voucher_signatures from auprom_demo_rls;
grant update (display_name) on auprom_mt_demo.app_users to auprom_demo_rls;
grant usage on all sequences in schema auprom_mt_demo to service_role;
grant execute on function auprom_mt_demo.current_user_id(), auprom_mt_demo.active_garage_id(), auprom_mt_demo.has_access(uuid, uuid, text[]),
  auprom_mt_demo.has_job_read(uuid, uuid, uuid), auprom_mt_demo.is_member(uuid), auprom_mt_demo.shares_garage(uuid),
  auprom_mt_demo.next_doc_no(uuid, uuid, text, text, integer), auprom_mt_demo.is_platform_admin(),
  auprom_mt_demo.create_garage(text, text, text, text, text), auprom_mt_demo.platform_list_garages(),
  auprom_mt_demo.platform_set_garage_status(uuid, text), auprom_mt_demo._iso(timestamptz), auprom_mt_demo.app_export_garage(uuid),
  auprom_mt_demo._export_job(auprom_mt_demo.jobs), auprom_mt_demo._export_claim(auprom_mt_demo.claims), auprom_mt_demo.app_save_garage(jsonb, text),
  auprom_mt_demo.app_save_job(jsonb), auprom_mt_demo.app_append_history(jsonb), auprom_mt_demo.app_read_history(timestamptz, timestamptz),
  auprom_mt_demo.app_set_member(text, text, uuid, boolean), auprom_mt_demo.app_photo_limits(), auprom_mt_demo.app_set_photo_limits(integer, integer)
  to auprom_demo_rls, service_role;
-- บัญชี (ทุกตัวตรวจบทบาทใน _acct_guard)
grant execute on function auprom_mt_demo.app_acct_settings(), auprom_mt_demo.app_acct_set_settings(jsonb), auprom_mt_demo.app_acct_parties(),
  auprom_mt_demo.app_acct_save_party(jsonb), auprom_mt_demo.app_acct_issue(jsonb), auprom_mt_demo.app_acct_cancel(uuid, text),
  auprom_mt_demo.app_acct_documents(jsonb), auprom_mt_demo.app_acct_document(uuid), auprom_mt_demo.app_acct_record_payment(jsonb),
  auprom_mt_demo.app_acct_void_payment(uuid, text), auprom_mt_demo.app_acct_apply_deposit(uuid, uuid), auprom_mt_demo.app_acct_payments(jsonb),
  auprom_mt_demo.app_acct_receivables(date), auprom_mt_demo.app_acct_add_purchase(jsonb), auprom_mt_demo.app_acct_void_purchase(uuid, text),
  auprom_mt_demo.app_acct_purchases(text), auprom_mt_demo.app_acct_sign(jsonb), auprom_mt_demo.app_acct_signatures(text, text),
  auprom_mt_demo.app_acct_void_reissue(jsonb), auprom_mt_demo.app_acct_issue_voucher(jsonb), auprom_mt_demo.app_acct_void_voucher(uuid, text),
  auprom_mt_demo.app_acct_vouchers(text), auprom_mt_demo.app_acct_voucher(uuid), auprom_mt_demo.app_acct_sign_voucher(jsonb)
  to auprom_demo_rls, service_role;
-- คอนโซลผู้ดูแลแพลตฟอร์ม — ทุกฟังก์ชันตรวจ is_platform_admin() ภายใน (ผู้ใช้อื่นเรียกได้แต่ถูกปฏิเสธ)
grant execute on function auprom_mt_demo.platform_log(text, uuid, jsonb), auprom_mt_demo.platform_garage_stats(),
  auprom_mt_demo.platform_create_garage(text, text, text, text, text), auprom_mt_demo.platform_update_garage(uuid, text, text, text, text, text),
  auprom_mt_demo.platform_list_branches(uuid), auprom_mt_demo.platform_list_members(uuid),
  auprom_mt_demo.platform_set_member(uuid, text, text, uuid, boolean), auprom_mt_demo.platform_remove_member(uuid, text),
  auprom_mt_demo.platform_reset_user_link(text), auprom_mt_demo.platform_read_history(uuid, timestamptz, timestamptz, integer),
  auprom_mt_demo.platform_read_audit(uuid, integer), auprom_mt_demo.platform_list_admins(), auprom_mt_demo.platform_export_garage(uuid),
  auprom_mt_demo.platform_snapshot_garage(uuid, text), auprom_mt_demo.platform_list_snapshots(uuid), auprom_mt_demo.platform_get_snapshot(uuid, uuid),
  auprom_mt_demo.platform_restore_snapshot(uuid, uuid, text), auprom_mt_demo.platform_delete_garage(uuid, text),
  auprom_mt_demo.platform_photo_limits(uuid), auprom_mt_demo.platform_set_photo_limits(uuid, integer, integer),
  auprom_mt_demo.platform_snapshot_media_refs(uuid, uuid) to auprom_demo_rls, service_role;
grant execute on function auprom_mt_demo.ensure_app_user(uuid, text, text), auprom_mt_demo.import_garage_json(jsonb, text, text, jsonb),
  auprom_mt_demo.undo_import(uuid), auprom_mt_demo.reconcile_garage_json(jsonb, uuid, jsonb, boolean),
  auprom_mt_demo.grant_platform_admin(text, text), auprom_mt_demo.revoke_platform_admin(text) to service_role;

commit;
