-- auprom_dev v2: สาขา, ผู้ใช้/สิทธิ์, เคลมประกัน, เงินสด, สต๊อก
-- สร้างจาก supabase/templates/auprom_v2.sql.tpl ด้วย scripts/gen-schema-v2.sh (อย่าแก้ไฟล์นี้ตรง ๆ)
-- ไฟล์ชุด prod และ dev สร้างจาก template เดียวกัน ต่างกันที่ชื่อ schema เท่านั้น
--
-- ห้ามรันกับฐานจริงจนกว่าเจ้าของอนุมัติ และต้อง dump ฐานก่อน (docs/schema-v2.md)
-- ต่อยอดจาก 20261118071000_auprom*.sql (ต้องมี shops, jobs, job_counters อยู่ก่อน — มี guard ตรวจ)
-- รันซ้ำได้ (idempotent) ทั้งไฟล์อยู่ใน transaction เดียว ถ้าผิดพลาดจะไม่เหลืออะไรค้าง
--
-- แนวทางสร้าง index: สร้างแบบปกติภายใน transaction (ตารางใหม่ว่าง, jobs/job_counters สร้าง index
-- ครั้งเดียวใต้ lock_timeout) ถ้า jobs ใหญ่เกินราว 100,000 แถว ให้สร้าง index ของ jobs ด้วย
-- CREATE INDEX CONCURRENTLY ด้วยมือก่อน (นอก transaction) แล้วค่อยรันไฟล์นี้ (if not exists จะข้ามให้)
-- FK บนตารางเดิม (jobs, job_counters) เพิ่มแบบ NOT VALID แล้ว VALIDATE ทีหลังที่
-- supabase/manual/auprom_v2_2_validate_fks*.sql
-- หลังไฟล์นี้ต้องทำต่อด้วยมือ (ไม่รันอัตโนมัติ): manual/auprom_v2_1 → 2 → 3 → 4

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- ───────── guard: ฐานต้องมี base schema และ v2 เวอร์ชันเก่า (ถ้ามี) ต้อง rollback ก่อน ─────────
do $guard$
declare
  missing text[] := '{}';
  r text;
  dup boolean;
  only_null text := '';
begin
  foreach r in array array['shops', 'jobs', 'job_counters'] loop
    if to_regclass('auprom_dev.' || r) is null then
      missing := missing || ('table auprom_dev.' || r);
    end if;
  end loop;
  if to_regclass('auprom_dev.jobs') is not null then
    foreach r in array array['shop_id', 'legacy_id', 'job_no', 'duplicate_flag'] loop
      if not exists (select 1 from pg_attribute where attrelid = 'auprom_dev.jobs'::regclass and attname = r and not attisdropped) then
        missing := missing || ('column auprom_dev.jobs.' || r);
      end if;
    end loop;
  end if;
  if to_regclass('auprom_dev.job_counters') is not null then
    foreach r in array array['shop_id', 'legacy_id'] loop
      if not exists (select 1 from pg_attribute where attrelid = 'auprom_dev.job_counters'::regclass and attname = r and not attisdropped) then
        missing := missing || ('column auprom_dev.job_counters.' || r);
      end if;
    end loop;
  end if;
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      missing := missing || ('role ' || r);
    end if;
  end loop;
  if array_length(missing, 1) > 0 then
    raise exception 'auprom v2 abort: base schema ไม่ครบ ขาด: %', array_to_string(missing, ', ');
  end if;

  -- v2 เวอร์ชันเก่า (ก่อนมี trigger touch_row) ต้อง rollback ก่อน ไม่งั้น create table if not exists จะข้ามและขาด constraint ใหม่
  if to_regclass('auprom_dev.branches') is not null and to_regprocedure('auprom_dev.touch_row()') is null then
    raise exception 'auprom v2 abort: พบ v2 เวอร์ชันเก่า ให้รัน supabase/rollbacks ก่อน (dump ก่อนถ้ามีข้อมูล)';
  end if;

  -- เลขงานซ้ำที่ยังไม่ติด duplicate_flag จะทำให้สร้าง unique index ไม่ได้ ให้รายงานชัด ๆ
  -- (ถ้ามี branch_id อยู่แล้ว ตรวจเฉพาะแถวที่ branch_id ว่าง เพราะแถวที่มีสาขาแล้วมี unique ต่อสาขาดูแลอยู่)
  if exists (select 1 from pg_attribute where attrelid = 'auprom_dev.jobs'::regclass and attname = 'branch_id' and not attisdropped) then
    only_null := ' and branch_id is null';
  end if;
  execute 'select exists (select 1 from auprom_dev.jobs where job_no <> '''' and not duplicate_flag' || only_null
       || ' group by shop_id, job_no having count(*) > 1)' into dup;
  if coalesce(dup, false) then
    raise exception 'auprom v2 abort: มีเลขงานซ้ำในร้านเดียวกัน (job_no ยังไม่ติด duplicate_flag) แก้หรือติด flag ก่อน ตรวจด้วย: select shop_id, job_no, count(*) from auprom_dev.jobs where job_no <> '''' and not duplicate_flag group by 1,2 having count(*) > 1';
  end if;
end
$guard$;

-- ───────── ฟังก์ชัน updated_at / version ─────────
-- update แถวไหนแล้วค่าเปลี่ยนจริง: updated_at = now(), version = เดิม + 1 (กันแอปลืมบวกเอง)
create or replace function auprom_dev.touch_row() returns trigger
language plpgsql
set search_path = pg_catalog
as $fn$
begin
  new.updated_at := now();
  new.version := old.version + 1;
  return new;
end
$fn$;

-- ───────── แพ็กเกจและสาขา ─────────
create table if not exists auprom_dev.shop_plans (
  shop_id uuid primary key references auprom_dev.shops (shop_id),
  plan text not null default 'standard',
  branch_quota integer not null default 1 check (branch_quota >= 1),  -- คิดเงินเพิ่มต่อสาขาที่เพิ่ม
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1
);

create table if not exists auprom_dev.branches (
  branch_id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references auprom_dev.shops (shop_id),
  code text not null,
  name text not null default '',
  is_default boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (shop_id, code),       -- ครอบ lookup ด้วย shop_id ด้วย (ไม่ต้องมี index shop_id แยก)
  unique (shop_id, branch_id),  -- ใช้เป็นเป้าหมาย composite FK
  constraint branches_default_active check (not is_default or active)
);
create unique index if not exists auprom_dev_branches_one_default on auprom_dev.branches (shop_id) where is_default;

-- ───────── งานและเลขงานแยกตามสาขา ─────────
-- branch_id ว่างได้ระหว่างย้ายข้อมูล แล้ว backfill (manual/auprom_v2_1) และบังคับ not null (manual/auprom_v2_3)
alter table auprom_dev.jobs add column if not exists branch_id uuid;
alter table auprom_dev.job_counters add column if not exists branch_id uuid;

-- FK บนตารางเดิมเพิ่มแบบ NOT VALID (ไม่สแกนทั้งตาราง) แถวใหม่/แถวที่แก้ถูกตรวจทันที แล้ว VALIDATE ทีหลัง
-- หมายเหตุ MATCH SIMPLE: branch_id ว่าง = ข้ามการตรวจ จึงต้องมี not null หลัง backfill
do $c$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'auprom_dev.jobs'::regclass and conname = 'jobs_branch_fk') then
    alter table auprom_dev.jobs add constraint jobs_branch_fk
      foreign key (shop_id, branch_id) references auprom_dev.branches (shop_id, branch_id) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'auprom_dev.job_counters'::regclass and conname = 'job_counters_branch_fk') then
    alter table auprom_dev.job_counters add constraint job_counters_branch_fk
      foreign key (shop_id, branch_id) references auprom_dev.branches (shop_id, branch_id) not valid;
  end if;
end
$c$;

create index if not exists auprom_dev_jobs_branch_idx on auprom_dev.jobs (shop_id, branch_id);
create index if not exists auprom_dev_job_counters_branch_idx on auprom_dev.job_counters (shop_id, branch_id);

-- เลขงานห้ามซ้ำในสาขาเดียวกัน (เลขที่ติด duplicate_flag ถูกยกเว้นจนกว่าจะแก้)
create unique index if not exists auprom_dev_jobs_no_per_branch
  on auprom_dev.jobs (shop_id, branch_id, job_no)
  where job_no <> '' and not duplicate_flag;
-- ระหว่างที่ branch_id ยังว่าง unique ด้านบนไม่ทำงาน (NULL ไม่เท่ากัน) จึงกันซ้ำระดับร้านไว้อีกชั้น
create unique index if not exists auprom_dev_jobs_no_null_branch
  on auprom_dev.jobs (shop_id, job_no)
  where branch_id is null and job_no <> '' and not duplicate_flag;

-- ตัวนับเลขงาน: unique ใหม่แยกตามสาขา (NULL สาขา นับรวมเป็นสาขาเดียว ด้วย coalesce)
-- unique เดิม job_counters_shop_id_legacy_id_key (shop_id, legacy_id) ยังอยู่ เพื่อไม่ให้ ON CONFLICT (shop_id, legacy_id)
-- ของสคริปต์ import พัง จนกว่าจะ backfill เสร็จ แล้วค่อยสลับด้วย manual/auprom_v2_4_swap_counter_unique.sql
-- (ก่อนสลับ สองสาขาจะมีตัวนับ legacy_id เดียวกัน เช่น OP-2612- ไม่ได้)
create unique index if not exists auprom_dev_job_counters_branch_uniq
  on auprom_dev.job_counters (shop_id, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), legacy_id);

-- ───────── ผู้ใช้และสิทธิ์ ─────────
create table if not exists auprom_dev.app_users (
  user_id uuid primary key default gen_random_uuid(),
  auth_issuer text not null default '',
  auth_subject text not null,
  email text not null default '',
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (auth_issuer, auth_subject),
  -- ownerKey ของแอปคือ email:<ตัวพิมพ์เล็ก> จึงบังคับตัวพิมพ์เล็กและไม่มีช่องว่างหัวท้าย
  constraint app_users_email_lower check (email = lower(btrim(email)))
);
create unique index if not exists auprom_dev_app_users_email_uniq on auprom_dev.app_users (lower(email)) where email <> '';

create table if not exists auprom_dev.memberships (
  membership_id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references auprom_dev.shops (shop_id),
  branch_id uuid,                                   -- ว่าง = ทุกสาขา
  user_id uuid not null references auprom_dev.app_users (user_id),
  role text not null check (role in ('owner','manager','creator','accountant','advisor','mechanic','contractor','qc_inspector')),
  staff_name text not null default '',              -- ชื่อเดิมใน ShopInfo ใช้จับคู่ตอนย้าย
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  foreign key (shop_id, branch_id) references auprom_dev.branches (shop_id, branch_id)
);
create unique index if not exists auprom_dev_memberships_uniq
  on auprom_dev.memberships (shop_id, user_id, role, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- ───────── เคลมประกัน ─────────
create table if not exists auprom_dev.claims (
  claim_id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references auprom_dev.shops (shop_id),
  branch_id uuid,
  legacy_id text not null,
  job_legacy_id text not null,
  title text not null default '',
  claim_number text not null default '',
  insurance_company text not null default '',
  insurer_branch text not null default '',
  source text not null default '' check (source in ('','emcs')),
  eclaim_no text not null default '',
  notify_no text not null default '',
  policy_no text not null default '',
  insured_name text not null default '',
  payment_status text not null default '',
  quoted_price numeric(12,2) not null default 0 check (quoted_price >= 0),
  discount numeric(12,2) not null default 0 check (discount >= 0),
  paid_amount numeric(12,2) not null default 0 check (paid_amount >= 0),
  cost_parts numeric(12,2) not null default 0 check (cost_parts >= 0),
  cost_labor numeric(12,2) not null default 0 check (cost_labor >= 0),
  cost_other numeric(12,2) not null default 0 check (cost_other >= 0),
  payment_due_at text not null default '',          -- เก็บเป็นข้อความตามเดิมก่อน แปลงเป็นวันที่หลังล้างข้อมูล
  paid_at text not null default '',
  approved_at text not null default '',
  legacy jsonb not null,                            -- ฟิลด์ที่ยังไม่แยกคอลัมน์ (extras, charges, ค่าเสียหาย ฯลฯ)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (shop_id, claim_id),
  unique (shop_id, claim_id, job_legacy_id),        -- เป้าหมาย FK ของ payments (บังคับให้ claim กับ job ตรงกัน)
  unique (shop_id, job_legacy_id, legacy_id),       -- ครอบ lookup ตามงานด้วย (ไม่ต้องมี index job แยก)
  foreign key (shop_id, job_legacy_id) references auprom_dev.jobs (shop_id, legacy_id),
  foreign key (shop_id, branch_id) references auprom_dev.branches (shop_id, branch_id)
);

create table if not exists auprom_dev.claim_lines (
  line_id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  claim_id uuid not null,
  legacy_id text not null,
  kind text not null check (kind in ('labor','part','other')),
  line_no integer not null default 0,
  part_no text not null default '',
  item text not null default '',
  qty numeric(12,3) not null default 0 check (qty >= 0),
  full_price numeric(12,2) not null default 0 check (full_price >= 0),
  quoted_grade text not null default '',
  quoted numeric(12,2) not null default 0 check (quoted >= 0),
  approved_grade text not null default '',
  approved numeric(12,2) not null default 0 check (approved >= 0),
  discount_pct numeric(6,2) not null default 0 check (discount_pct between 0 and 100),
  supplier text not null default '',
  round text not null default '',
  status text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (claim_id, legacy_id),                     -- ครอบ lookup ตาม claim_id ด้วย
  foreign key (shop_id, claim_id) references auprom_dev.claims (shop_id, claim_id) on delete cascade
);

-- ───────── เงินสด: รายการรับ/จ่ายและงวดผ่อน ─────────
-- แถวที่ paid_at ว่าง = งวดที่นัดไว้แต่ยังไม่จ่าย (ตรงกับ installments เดิม)
-- direction: refund และ expense คือเงินออก (out) ส่วน deposit/installment/full/claim_payout คือเงินเข้า (in)
create table if not exists auprom_dev.payments (
  payment_id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references auprom_dev.shops (shop_id),
  branch_id uuid,
  job_legacy_id text,
  claim_id uuid,
  legacy_id text,
  direction text not null default 'in' check (direction in ('in','out')),
  kind text not null default 'full' check (kind in ('deposit','installment','full','claim_payout','refund','expense')),
  method text not null default 'cash' check (method in ('cash','transfer','card','cheque','other')),
  amount numeric(12,2) not null check (amount > 0),
  due_at text not null default '',
  paid_at timestamptz,
  note text not null default '',
  recorded_by uuid references auprom_dev.app_users (user_id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint payments_direction_kind check ((kind in ('refund','expense')) = (direction = 'out')),
  constraint payments_claim_needs_job check (claim_id is null or job_legacy_id is not null),
  foreign key (shop_id, job_legacy_id) references auprom_dev.jobs (shop_id, legacy_id),
  -- claim ต้องเป็นของงานเดียวกับ payment (MATCH SIMPLE: ถ้า claim_id ว่างจะข้าม)
  foreign key (shop_id, claim_id, job_legacy_id) references auprom_dev.claims (shop_id, claim_id, job_legacy_id),
  foreign key (shop_id, branch_id) references auprom_dev.branches (shop_id, branch_id)
);

create table if not exists auprom_dev.cash_closings (
  closing_id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references auprom_dev.shops (shop_id),
  branch_id uuid not null,
  day date not null,
  opening_amount numeric(12,2) not null default 0 check (opening_amount >= 0),
  expected_amount numeric(12,2) not null default 0,
  counted_amount numeric(12,2) check (counted_amount is null or counted_amount >= 0),
  note text not null default '',
  closed_by uuid references auprom_dev.app_users (user_id),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (branch_id, day),
  foreign key (shop_id, branch_id) references auprom_dev.branches (shop_id, branch_id)
);

-- ───────── สต๊อก (ย้ายจาก stockItems/stockMoves ใน ShopInfo) ─────────
-- ยอดคงเหลือคำนวณจาก stock_moves ไม่เก็บซ้ำ
-- kind 'in'/'out': qty > 0 เป็นจำนวนที่รับเข้า/จ่ายออก
-- kind 'adjust': qty >= 0 คือ "ยอดคงเหลือใหม่" (ตรงกับ src/routes/stock.tsx ช่อง "ยอดคงเหลือใหม่" และ stock.ts ที่ยอม adjust = 0)
--   ยอดคงเหลือ = ยอดของ adjust ล่าสุด + in − out ที่เกิดหลังจากนั้น
create table if not exists auprom_dev.stock_items (
  item_id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references auprom_dev.shops (shop_id),
  branch_id uuid not null,
  legacy_id text not null,
  sku text not null default '',
  name text not null default '',
  unit text not null default '',
  min_qty numeric(12,3) not null default 0 check (min_qty >= 0),
  cost numeric(12,2) not null default 0 check (cost >= 0),
  location text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (shop_id, branch_id, item_id),             -- เป้าหมาย FK ของ stock_moves (บังคับให้สาขาตรงกับของ)
  unique (branch_id, legacy_id),
  foreign key (shop_id, branch_id) references auprom_dev.branches (shop_id, branch_id)
);

create table if not exists auprom_dev.stock_moves (
  move_id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  branch_id uuid not null,
  item_id uuid not null,
  legacy_id text,
  kind text not null check (kind in ('in','out','adjust')),
  qty numeric(12,3) not null,
  unit_cost numeric(12,2) not null default 0 check (unit_cost >= 0),
  job_legacy_id text,
  plate text not null default '',
  note text not null default '',
  at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint stock_moves_qty check ((kind = 'adjust' and qty >= 0) or (kind <> 'adjust' and qty > 0)),
  -- สาขาของรายการเคลื่อนไหวต้องตรงกับสาขาของสินค้า (และสาขานั้นต้องอยู่ใน shop เดียวกันโดยอ้อมผ่าน stock_items)
  foreign key (shop_id, branch_id, item_id) references auprom_dev.stock_items (shop_id, branch_id, item_id),
  foreign key (shop_id, job_legacy_id) references auprom_dev.jobs (shop_id, legacy_id)
);

-- ───────── index (FK ทุกตัวมี index นำหน้า ยกเว้นที่ unique ด้านบนครอบอยู่แล้ว) ─────────
create index if not exists auprom_dev_memberships_user_idx on auprom_dev.memberships (user_id);
create index if not exists auprom_dev_memberships_branch_idx on auprom_dev.memberships (shop_id, branch_id);
create index if not exists auprom_dev_claims_branch_idx on auprom_dev.claims (shop_id, branch_id);
create index if not exists auprom_dev_payments_shop_branch_idx on auprom_dev.payments (shop_id, branch_id, paid_at);
create index if not exists auprom_dev_payments_job_idx on auprom_dev.payments (shop_id, job_legacy_id);
create index if not exists auprom_dev_payments_claim_idx on auprom_dev.payments (shop_id, claim_id, job_legacy_id) where claim_id is not null;
create index if not exists auprom_dev_payments_recorded_by_idx on auprom_dev.payments (recorded_by) where recorded_by is not null;
create index if not exists auprom_dev_cash_closings_shop_idx on auprom_dev.cash_closings (shop_id, day);
create index if not exists auprom_dev_cash_closings_closed_by_idx on auprom_dev.cash_closings (closed_by) where closed_by is not null;
create index if not exists auprom_dev_stock_items_shop_idx on auprom_dev.stock_items (shop_id, branch_id);
create index if not exists auprom_dev_stock_moves_item_idx on auprom_dev.stock_moves (item_id, at);
create index if not exists auprom_dev_stock_moves_job_idx on auprom_dev.stock_moves (shop_id, job_legacy_id) where job_legacy_id is not null;

-- ───────── trigger, RLS และสิทธิ์ (รูปแบบเดียวกับตารางเดิม) ─────────
do $rls$
declare
  t text;
begin
  foreach t in array array['shop_plans','branches','app_users','memberships','claims','claim_lines','payments','cash_closings','stock_items','stock_moves'] loop
    execute format('drop trigger if exists touch_row on auprom_dev.%I', t);
    execute format('create trigger touch_row before update on auprom_dev.%I for each row when (old.* is distinct from new.*) execute function auprom_dev.touch_row()', t);
    execute format('alter table auprom_dev.%I enable row level security', t);
    execute format('alter table auprom_dev.%I force row level security', t);
    execute format('drop policy if exists deny_anon_authenticated on auprom_dev.%I', t);
    execute format('create policy deny_anon_authenticated on auprom_dev.%I for all to anon, authenticated using (false) with check (false)', t);
  end loop;
end
$rls$;

revoke all on function auprom_dev.touch_row() from public, anon, authenticated;
revoke all on all tables in schema auprom_dev from public, anon, authenticated;
grant usage on schema auprom_dev to service_role;
grant select, insert, update, delete on all tables in schema auprom_dev to service_role;
grant execute on function auprom_dev.touch_row() to service_role;

commit;
