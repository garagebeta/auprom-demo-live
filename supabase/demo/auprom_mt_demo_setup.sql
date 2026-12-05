-- เว็บสาธิตบน Render ใช้ schema auprom_mt_demo (สร้างจาก template เดียวกับ auprom_mt ด้วย scripts/gen-schema-mt.sh)
-- ลำดับ: 1) สร้าง role (รหัสผ่านไม่อยู่ใน repo — ตั้งตอนรันเท่านั้น)  2) migration auprom_mt_demo  3) ไฟล์นี้
--   create role auprom_demo_rls nologin noinherit;                       -- role ที่ policy RLS ของ demo ผูกไว้
--   create role auprom_demo_app login noinherit password '<ตั้งตอนรัน>';   -- role ที่เว็บใช้ต่อฐานข้อมูล
-- ไม่แตะ schema/role/การตั้งค่าเดิมใด ๆ ของโปรเจกต์ ; ไม่ให้สิทธิ์ role ของ Data API (anon/authenticated)
begin;
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'auprom_demo_rls') or not exists (select 1 from pg_roles where rolname = 'auprom_demo_app') then
    raise exception 'สร้าง role auprom_demo_rls และ auprom_demo_app ก่อน';
  end if;
  if exists (select 1 from pg_roles where rolname = 'auprom_demo_app' and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb)) then
    raise exception 'auprom_demo_app ต้องเป็น role ธรรมดา (ไม่ superuser/bypassrls/createrole/createdb)';
  end if;
end $$;
-- เว็บสลับเป็น auprom_demo_rls ทุกธุรกรรม (SET LOCAL ROLE) — role ของเว็บเองไม่มีสิทธิ์ใน schema ข้อมูลอู่โดยตรง (noinherit)
grant auprom_demo_rls to auprom_demo_app;
-- ผูกบัญชีที่ล็อกอินแล้ว (อีเมลที่เซิร์ฟเวอร์ยืนยัน) กับ app_users ครั้งแรก
grant execute on function auprom_mt_demo.ensure_app_user(uuid, text, text) to auprom_demo_rls;
-- ตาราง login / ไฟล์ของตัวเว็บ อยู่ใน schema แยก ; role ของเว็บสร้างตารางในนี้ได้ (ตารางเป็นของ role เว็บ)
-- (schema เป็นของผู้รันสคริปต์ — บน Supabase ผู้ดูแลไม่ได้ SET ROLE เป็น role ใหม่ จึงไม่ใช้ authorization)
create schema if not exists auprom_mt_demo_app;
revoke all on schema auprom_mt_demo_app from public;
grant usage, create on schema auprom_mt_demo_app to auprom_demo_app;
alter role auprom_demo_app set search_path = auprom_mt_demo_app;
commit;
