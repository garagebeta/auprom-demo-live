-- auprom_dev v2 ขั้น 1/4: backfill สาขาหลักให้ทุกร้านและทุกงาน (ไม่รันอัตโนมัติ — รันด้วยมือหลังเจ้าของอนุมัติ)
-- สร้างจาก supabase/templates ด้วย scripts/gen-schema-v2.sh (อย่าแก้ตรง ๆ)
-- ทำอะไร: (1) สร้างสาขาหลัก code 'main' ให้ร้านที่ยังไม่มีสาขา default พร้อมแถว shop_plans
--         (2) ตรวจเลขงานซ้ำหลังรวมสาขา ถ้ามีซ้ำ → หยุดและแสดงรายการ (ไม่แก้ข้อมูลให้)
--         (3) ใส่ branch_id ให้ jobs และ job_counters ที่ยังว่าง
-- ต้อง dump ก่อน (docs/schema-v2.md) ทั้งไฟล์เป็น transaction เดียว ถ้ามีข้อผิดพลาดจะย้อนทั้งหมด
-- ตารางใหญ่มาก: ปรับ update เป็นก้อนละ ~5,000 แถวด้วยมือ (ใส่ limit ผ่าน subquery ctid) แล้วรันซ้ำจนครบ

begin;
set local lock_timeout = '5s';
set local statement_timeout = '300s';

do $bf$
declare
  dups text;
  left_jobs bigint;
  left_counters bigint;
begin
  if to_regclass('auprom_dev.branches') is null then
    raise exception 'ต้องรัน migrations/20261204090000_auprom_v2*.sql ก่อน';
  end if;

  -- (1) สาขาหลักของทุกร้าน (ถ้ารหัส 'main' ชนกับสาขาที่ไม่ใช่ default จะไม่สร้างซ้ำ แล้วไปติดที่ตรวจด้านล่าง)
  insert into auprom_dev.branches (shop_id, code, name, is_default)
  select s.shop_id, 'main', 'สาขาหลัก', true
  from auprom_dev.shops s
  where not exists (select 1 from auprom_dev.branches b where b.shop_id = s.shop_id and b.is_default)
  on conflict (shop_id, code) do nothing;

  if exists (select 1 from auprom_dev.shops s where not exists (select 1 from auprom_dev.branches b where b.shop_id = s.shop_id and b.is_default)) then
    raise exception 'มีร้านที่ยังไม่มีสาขา default (รหัส main ชนกับสาขาเดิม) ตั้ง is_default ให้สาขาใดสาขาหนึ่งก่อน';
  end if;

  insert into auprom_dev.shop_plans (shop_id)
  select shop_id from auprom_dev.shops
  on conflict (shop_id) do nothing;

  -- (2) เลขงานซ้ำหลังรวมสาขา: แถวที่ branch_id ว่างจะไปอยู่สาขา default ถ้าชนกับแถวที่มีสาขาอยู่แล้วต้องหยุด
  select string_agg(format('shop=%s job_no=%s x%s', shop_id, job_no, n), E'\n' order by shop_id, job_no)
    into dups
  from (
    select j.shop_id, j.job_no, count(*) n
    from auprom_dev.jobs j
    left join auprom_dev.branches d on d.shop_id = j.shop_id and d.is_default
    where j.job_no <> '' and not j.duplicate_flag
    group by j.shop_id, coalesce(j.branch_id, d.branch_id), j.job_no
    having count(*) > 1
    limit 20
  ) x;
  if dups is not null then
    raise exception E'backfill หยุด: มีเลขงานซ้ำหลังรวมเข้าสาขาหลัก (แสดงสูงสุด 20 รายการ) แก้หรือติด duplicate_flag ก่อน:\n%', dups;
  end if;

  -- (3) ใส่สาขา
  update auprom_dev.jobs j set branch_id = d.branch_id
  from auprom_dev.branches d
  where d.shop_id = j.shop_id and d.is_default and j.branch_id is null;

  update auprom_dev.job_counters c set branch_id = d.branch_id
  from auprom_dev.branches d
  where d.shop_id = c.shop_id and d.is_default and c.branch_id is null;

  select count(*) into left_jobs from auprom_dev.jobs where branch_id is null;
  select count(*) into left_counters from auprom_dev.job_counters where branch_id is null;
  if left_jobs > 0 or left_counters > 0 then
    raise exception 'backfill ไม่ครบ: jobs ว่าง % แถว, job_counters ว่าง % แถว (ย้อนทั้งหมด)', left_jobs, left_counters;
  end if;
end
$bf$;

commit;
