-- ย้อน auprom_dev v2 (คู่กับ migrations/20261204090000_auprom_v2*.sql)
-- สร้างจาก supabase/templates/auprom_v2_rollback.sql.tpl ด้วย scripts/gen-schema-v2.sh (อย่าแก้ตรง ๆ)
--
-- คำเตือน: ลบตารางใหม่ทั้ง 10 ตารางพร้อมข้อมูล และลบคอลัมน์ branch_id (ความสัมพันธ์งาน→สาขาหาย)
-- ต้อง dump ก่อนถ้ามีข้อมูล (docs/schema-v2.md) ถ้ามีข้อมูลอยู่ ไฟล์นี้จะหยุดเอง
-- เว้นแต่แก้บรรทัด set_config ด้านล่างจาก 'no' เป็น 'yes' เพื่อยืนยัน
-- รันซ้ำได้ (idempotent) ทั้งไฟล์อยู่ใน transaction เดียว
-- ถ้าเคยสลับ unique ของ job_counters (manual/auprom_v2_4) และมีตัวนับของหลายสาขา legacy_id ซ้ำกัน
-- การคืน unique เดิม (shop_id, legacy_id) จะล้มเหลวและย้อนทั้งหมด ต้องรวมตัวนับให้เหลือหนึ่งแถวต่อ legacy_id ก่อน

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

select set_config('auprom.rollback_confirm', 'no', true);

do $guard$
declare
  t text;
  n bigint;
  total bigint := 0;
begin
  foreach t in array array['stock_moves','stock_items','cash_closings','payments','claim_lines','claims','memberships','app_users','branches','shop_plans'] loop
    if to_regclass('auprom_dev.' || t) is not null then
      execute format('select count(*) from auprom_dev.%I', t) into n;
      total := total + n;
    end if;
  end loop;
  if exists (select 1 from pg_attribute where attrelid = to_regclass('auprom_dev.jobs') and attname = 'branch_id' and not attisdropped) then
    execute 'select count(*) from auprom_dev.jobs where branch_id is not null' into n;
    total := total + n;
  end if;
  if exists (select 1 from pg_attribute where attrelid = to_regclass('auprom_dev.job_counters') and attname = 'branch_id' and not attisdropped) then
    execute 'select count(*) from auprom_dev.job_counters where branch_id is not null' into n;
    total := total + n;
  end if;
  if total > 0 and coalesce(current_setting('auprom.rollback_confirm', true), 'no') <> 'yes' then
    raise exception 'rollback หยุด: พบข้อมูล % แถวในตาราง/คอลัมน์ v2 ให้ dump ก่อน แล้วแก้ set_config ด้านบนเป็น ''yes''', total;
  end if;
end
$guard$;

-- ลำดับ: ตารางลูก → แม่ (ตารางที่ drop จะลบ index/policy/trigger ของตัวเองไปด้วย)
drop table if exists auprom_dev.stock_moves;
drop table if exists auprom_dev.stock_items;
drop table if exists auprom_dev.cash_closings;
drop table if exists auprom_dev.payments;
drop table if exists auprom_dev.claim_lines;
drop table if exists auprom_dev.claims;
drop table if exists auprom_dev.memberships;
drop table if exists auprom_dev.app_users;

-- ตารางเดิม: คืน unique เดิมของ job_counters (ถ้าเคยสลับ) แล้วลบของ v2
do $undo$
begin
  if to_regclass('auprom_dev.job_counters') is not null
     and exists (select 1 from pg_attribute where attrelid = 'auprom_dev.job_counters'::regclass and attname = 'branch_id' and not attisdropped)
     and not exists (select 1 from pg_constraint where conrelid = 'auprom_dev.job_counters'::regclass and contype = 'u' and conname = 'job_counters_shop_id_legacy_id_key') then
    alter table auprom_dev.job_counters add constraint job_counters_shop_id_legacy_id_key unique (shop_id, legacy_id);
  end if;
end
$undo$;

drop index if exists auprom_dev.auprom_dev_job_counters_branch_uniq;
drop index if exists auprom_dev.auprom_dev_job_counters_branch_idx;
drop index if exists auprom_dev.auprom_dev_jobs_no_per_branch;
drop index if exists auprom_dev.auprom_dev_jobs_no_null_branch;
drop index if exists auprom_dev.auprom_dev_jobs_branch_idx;
alter table if exists auprom_dev.job_counters drop constraint if exists job_counters_branch_fk;
alter table if exists auprom_dev.job_counters drop column if exists branch_id;
alter table if exists auprom_dev.jobs drop constraint if exists jobs_branch_fk;
alter table if exists auprom_dev.jobs drop column if exists branch_id;

drop table if exists auprom_dev.branches;
drop table if exists auprom_dev.shop_plans;
drop function if exists auprom_dev.touch_row();

commit;
