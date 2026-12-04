-- ร่าง (DRAFT) — ยังไม่ได้รัน และห้ามรันจนกว่าเจ้าของอนุมัติ
-- เปิด RLS ให้ตารางทั้งหมดใน schema auprom_dev ของฐานข้อมูลจริง (48 ตารางตอนตรวจ 4 ธ.ค. 2026)
--
-- ผลตรวจแบบอ่านอย่างเดียว (ไม่ได้แก้อะไร):
--   * RLS ปิดทั้ง 48 ตาราง เจ้าของตารางคือ postgres
--   * anon และ authenticated ไม่มีสิทธิ์ใช้ schema นี้ (schema ACL: postgres, auprom_dev_runtime เท่านั้น)
--     และไม่มี grant บนตารางใดเลย → ต่อให้ schema ถูก expose ใน PostgREST ก็เรียกผ่าน API ไม่ได้ (permission denied)
--     การเปิด RLS จึงเป็นชั้นป้องกันเสริม (defense in depth) ไม่ใช่การปิดช่องที่ถูกเจาะอยู่
--   * role ที่แอปใช้คือ auprom_dev_runtime: ไม่ใช่เจ้าของตาราง ไม่มี BYPASSRLS
--     มี SELECT/INSERT/UPDATE/DELETE บน 47 ตาราง (_connection_probe ไม่มี grant)
--     ดังนั้น **ถ้าเปิด RLS โดยไม่มี policy ให้ role นี้ แอปที่ใช้ auprom_dev จะอ่าน/เขียนไม่ได้ทันที**
--     ไฟล์นี้จึงเพิ่ม policy อนุญาตเต็มสำหรับ auprom_dev_runtime ก่อนเปิด RLS
--   * เจ้าของตาราง (postgres) ไม่ถูก RLS บังคับ (ไม่ใช้ FORCE โดยเจตนา เพื่อไม่ให้ migration/การดูแลล็อกตัวเอง)
--
-- ที่ยังไม่รู้: schema auprom_dev ถูก expose ใน PostgREST หรือไม่ — ค่านี้อยู่ในการตั้งค่า API ของโปรเจกต์ (dashboard
-- Settings > API > Exposed schemas) ไม่ได้อยู่ในฐานข้อมูลให้ query จึงตรวจจาก SQL ไม่ได้ ให้เจ้าของเปิดดูเอง
--
-- ลำดับแนะนำ: dump ก่อน → รันบน branch/โปรเจกต์ทดสอบ → ทดสอบแอปกับ role auprom_dev_runtime → ค่อยรันจริง
-- ย้อนกลับ: ท้ายไฟล์มีบล็อก rollback (คอมเมนต์)

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $rls$
declare
  t record;
  n int;
begin
  if not exists (select 1 from pg_roles where rolname = 'auprom_dev_runtime') then
    raise exception 'ไม่พบ role auprom_dev_runtime หยุด (ถ้าเปิด RLS โดยไม่มี policy ให้ role ของแอป แอปจะพัง)';
  end if;
  if exists (select 1 from pg_roles where rolname = 'auprom_dev_runtime' and (rolbypassrls or rolsuper)) then
    raise notice 'auprom_dev_runtime มี BYPASSRLS อยู่แล้ว policy ด้านล่างจะไม่จำเป็นแต่ไม่เป็นอันตราย';
  end if;
  select count(*) into n from pg_tables where schemaname = 'auprom_dev';
  if n <> 48 then
    raise exception 'พบ % ตารางใน auprom_dev (คาด 48) รายการเปลี่ยนไป ให้ตรวจและแก้ไฟล์ก่อนรัน', n;
  end if;

  for t in select tablename from pg_tables where schemaname = 'auprom_dev' order by tablename loop
    -- 1) policy ให้ role ของแอปใช้งานได้เหมือนเดิม (ทำก่อนเปิด RLS)
    execute format('drop policy if exists runtime_all on auprom_dev.%I', t.tablename);
    execute format('create policy runtime_all on auprom_dev.%I for all to auprom_dev_runtime using (true) with check (true)', t.tablename);
    -- 2) ปฏิเสธ anon/authenticated อย่างชัดเจน (รูปแบบเดียวกับตาราง auprom)
    execute format('drop policy if exists deny_anon_authenticated on auprom_dev.%I', t.tablename);
    execute format('create policy deny_anon_authenticated on auprom_dev.%I for all to anon, authenticated using (false) with check (false)', t.tablename);
    -- 3) เปิด RLS
    execute format('alter table auprom_dev.%I enable row level security', t.tablename);
  end loop;
end
$rls$;

commit;

-- ───────── rollback (รันแยกถ้าแอปมีปัญหา) ─────────
-- begin;
-- do $undo$ declare t record; begin
--   for t in select tablename from pg_tables where schemaname = 'auprom_dev' loop
--     execute format('alter table auprom_dev.%I disable row level security', t.tablename);
--     execute format('drop policy if exists runtime_all on auprom_dev.%I', t.tablename);
--     execute format('drop policy if exists deny_anon_authenticated on auprom_dev.%I', t.tablename);
--   end loop;
-- end $undo$;
-- commit;
