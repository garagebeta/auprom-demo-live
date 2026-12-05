-- ย้อน auprom_mt_demo ทั้ง schema (คู่กับ migrations/20261205090000_auprom_mt*.sql)
-- สร้างจาก supabase/templates/auprom_mt_rollback.sql.tpl ด้วย scripts/gen-schema-mt.sh (อย่าแก้ตรง ๆ)
--
-- ลบ schema auprom_mt_demo ทั้งหมด (ตาราง ฟังก์ชัน policy) — ไม่แตะ schema อื่น ไม่แตะ storage/auth
-- ถ้ามีข้อมูลอู่อยู่จะหยุดเอง เว้นแต่ dump ก่อนแล้วแก้บรรทัด set_config ด้านล่างจาก 'no' เป็น 'yes'
-- รันซ้ำได้ ทั้งไฟล์อยู่ใน transaction เดียว

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

select set_config('auprom_mt.rollback_confirm', 'no', true);

do $guard$
declare n bigint := 0;
begin
  if 'auprom_mt_demo' in ('public', 'auprom', 'auprom_dev', 'auth', 'storage') then
    raise exception 'rollback หยุด: ชื่อ schema ต้องห้าม';
  end if;
  if to_regclass('auprom_mt_demo.garages') is not null then
    execute 'select count(*) from auprom_mt_demo.garages' into n;
  end if;
  if n > 0 and coalesce(current_setting('auprom_mt.rollback_confirm', true), 'no') <> 'yes' then
    raise exception 'rollback หยุด: พบข้อมูล % อู่ใน auprom_mt_demo ให้ dump ก่อน แล้วแก้ set_config ด้านบนเป็น ''yes''', n;
  end if;
end
$guard$;

drop schema if exists auprom_mt_demo cascade;

commit;
