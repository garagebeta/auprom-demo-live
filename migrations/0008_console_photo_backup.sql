-- DEMO: สำรองรูปแบบเพิ่มทีละส่วน (incremental) สำหรับคอนโซลผู้ดูแลระบบ
--   รูปในอู่ชื่อไฟล์ = sha256 ของเนื้อหา (garages/<อู่>/media/<id>.txt) → เก็บรูปละ 1 ชุดต่ออู่ (console_media_blobs)
--   แต่ละการสำรอง (snapshot) มีเพียงรายการอ้างอิงรหัสรูป (console_snapshot_media) ไม่ copy รูปซ้ำ
--   ลบการสำรองเก่า (เก็บล่าสุด 20) → ลบเฉพาะรูปที่ไม่มีการสำรองใดอ้างอิงแล้ว
-- ใช้ได้เฉพาะผ่านเซิร์ฟเวอร์คอนโซล (บัญชีฐานข้อมูลของแอป) ; รูปไม่ถูกเปิดผ่าน RLS/สาธารณะ
create table if not exists console_media_blobs (
  garage_id        uuid not null,
  hash             text not null,
  mime             text not null default 'image/jpeg',
  size             bigint not null,                 -- ไบต์ที่เก็บจริงในตารางนี้
  bytes            bytea,                           -- รูป (ถอดจาก base64 → เล็กกว่า ~25%)
  text_body        text,                            -- ใช้เมื่อถอด base64 แล้วประกอบกลับให้ตรงเดิมไม่ได้
  added_snapshot   uuid,
  added_at         timestamptz not null default now(),
  primary key (garage_id, hash),
  check ((bytes is not null) <> (text_body is not null))
);

create table if not exists console_snapshot_media (
  garage_id    uuid not null,
  snapshot_id  uuid not null,
  hash         text not null,
  primary key (garage_id, snapshot_id, hash)
);
create index if not exists console_snapshot_media_hash on console_snapshot_media (garage_id, hash);

create table if not exists console_photo_backups (
  garage_id    uuid not null,
  snapshot_id  uuid not null,
  status       text not null default 'running' check (status in ('running', 'done', 'failed')),
  refs         integer not null default 0,        -- จำนวนรูปที่การสำรองนี้อ้างอิง
  new_files    integer not null default 0,        -- รูปใหม่ที่รอบนี้เพิ่มเข้าที่เก็บ
  new_bytes    bigint  not null default 0,
  reused_files integer not null default 0,        -- รูปที่มีในที่เก็บอยู่แล้ว (ไม่เก็บซ้ำ)
  missing      integer not null default 0,        -- อ้างอิงอยู่แต่หาไฟล์รูปไม่พบตอนสำรอง
  error        text,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  primary key (garage_id, snapshot_id)
);

-- สำรองรูป: ใส่เฉพาะรูปที่ยังไม่มีในที่เก็บ แล้วบันทึกรายการอ้างอิงของ snapshot นี้ (ทำซ้ำได้ ไม่เพิ่มซ้ำ)
create or replace function console_backup_media(p_garage uuid, p_snapshot uuid, p_hashes text[])
returns table (new_files integer, new_bytes bigint, reused_files integer, missing integer)
language plpgsql as $$
declare
  h text; body text; b64 text; mime text; raw bytea; n integer := 0; nb bigint := 0; re integer := 0; mi integer := 0; sz bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('console_media:' || p_garage::text, 0));
  foreach h in array coalesce(p_hashes, '{}'::text[]) loop
    if exists (select 1 from console_media_blobs x where x.garage_id = p_garage and x.hash = h) then
      re := re + 1;
    else
      select o.body into body from demo_objects o where o.path = 'garages/' || p_garage::text || '/media/' || h || '.txt';
      if body is null then
        mi := mi + 1;
        continue;
      end if;
      mime := substring(body from '^data:([^;,]+);base64,');
      raw := null;
      if mime is not null then
        b64 := substr(body, position(',' in body) + 1);
        begin
          raw := decode(b64, 'base64');
          -- ต้องประกอบกลับได้ตรงตัวอักษรเดิม ไม่เช่นนั้นเก็บเป็นข้อความ
          if 'data:' || mime || ';base64,' || translate(encode(raw, 'base64'), E'\n', '') is distinct from body then raw := null; end if;
        exception when others then
          raw := null;
        end;
      end if;
      if raw is not null then
        sz := octet_length(raw);
        insert into console_media_blobs (garage_id, hash, mime, size, bytes, added_snapshot) values (p_garage, h, mime, sz, raw, p_snapshot);
      else
        sz := octet_length(body);
        insert into console_media_blobs (garage_id, hash, mime, size, text_body, added_snapshot) values (p_garage, h, coalesce(mime, 'text/plain'), sz, body, p_snapshot);
      end if;
      n := n + 1;
      nb := nb + sz;
    end if;
    insert into console_snapshot_media (garage_id, snapshot_id, hash) values (p_garage, p_snapshot, h) on conflict do nothing;
  end loop;
  return query select n, nb, re, mi;
end $$;

-- กู้รูปของ snapshot กลับที่เก็บของอู่ (เฉพาะรูปที่หายไป ; รูปที่ยังอยู่ไม่แตะ)
create or replace function console_restore_media(p_garage uuid, p_snapshot uuid)
returns table (restored integer, already_present integer, total integer)
language plpgsql as $$
declare
  r record; body text; n integer := 0; have integer := 0; tot integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('console_media:' || p_garage::text, 0));
  for r in
    select m.hash, b.mime, b.bytes, b.text_body
      from console_snapshot_media m join console_media_blobs b on b.garage_id = m.garage_id and b.hash = m.hash
     where m.garage_id = p_garage and m.snapshot_id = p_snapshot
  loop
    tot := tot + 1;
    if exists (select 1 from demo_objects o where o.path = 'garages/' || p_garage::text || '/media/' || r.hash || '.txt') then
      have := have + 1;
    else
      body := coalesce(r.text_body, 'data:' || r.mime || ';base64,' || translate(encode(r.bytes, 'base64'), E'\n', ''));
      insert into demo_objects (path, body, content_type, etag, updated_at)
      values ('garages/' || p_garage::text || '/media/' || r.hash || '.txt', body, 'text/plain',
              left(encode(sha256(convert_to(body, 'UTF8')), 'hex'), 32), now())
      on conflict (path) do nothing;
      n := n + 1;
    end if;
  end loop;
  return query select n, have, tot;
end $$;

-- ลบรายการอ้างอิงของ snapshot ที่ถูกตัดทิ้งแล้ว แล้วลบเฉพาะรูปที่ "ไม่มี snapshot ใดอ้างอิง" ; รูปที่ snapshot ที่เหลือใช้ร่วมอยู่ไม่ถูกลบ
create or replace function console_gc_media(p_garage uuid, p_keep uuid[])
returns table (dropped_refs integer, dropped_files integer, freed_bytes bigint)
language plpgsql as $$
declare dr integer := 0; df integer := 0; fb bigint := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('console_media:' || p_garage::text, 0));
  delete from console_snapshot_media where garage_id = p_garage and snapshot_id <> all (coalesce(p_keep, '{}'::uuid[]));
  get diagnostics dr = row_count;
  delete from console_photo_backups where garage_id = p_garage and snapshot_id <> all (coalesce(p_keep, '{}'::uuid[]));
  with gone as (
    delete from console_media_blobs b
     where b.garage_id = p_garage
       and not exists (select 1 from console_snapshot_media m where m.garage_id = b.garage_id and m.hash = b.hash)
    returning b.size)
  select count(*)::integer, coalesce(sum(size), 0)::bigint into df, fb from gone;
  return query select dr, df, fb;
end $$;
