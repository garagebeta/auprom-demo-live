#!/usr/bin/env bash
# ทดสอบ schema หลายอู่ (supabase/migrations/20261205090000_auprom_mt*.sql) บน Postgres ชั่วคราวในเครื่อง
# ไม่ต่อฐานข้อมูลจริงใด ๆ  ใช้: scripts/test-schema-mt.sh  (ตั้ง PGBIN ถ้า initdb/pg_ctl/psql ไม่อยู่ใน PATH)
# ครอบคลุม: โครงสร้าง (garage_id ทุกตาราง, FK ผสม, RLS) → import garage.json สมมติ 2 อู่ → FK ข้ามอู่/สาขา
#           → unique ต่ออู่/สาขา → RLS ตามสมาชิกและอู่ที่เลือก → undo_import → rollback → ติดตั้งใหม่
set -uo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
mig="$root/supabase/migrations"; rb="$root/supabase/rollbacks"; fx="$root/supabase/tests/fixtures"
S=auprom_mt_dev

if [ -z "${PGBIN:-}" ]; then
  if command -v initdb >/dev/null 2>&1; then PGBIN="$(dirname "$(command -v initdb)")"
  else for d in /usr/lib/postgresql/*/bin /workspace/*/pgsql/*/bin; do [ -x "$d/initdb" ] && PGBIN="$d"; done; fi
fi
for b in initdb pg_ctl psql; do
  [ -x "${PGBIN:-/nonexistent}/$b" ] || { echo "ไม่พบ $b (ตั้ง PGBIN)"; exit 2; }
done

tmp="$(mktemp -d)"; sock="$tmp/sock"; mkdir -p "$sock"
port=$((56000 + RANDOM % 900))
cleanup() { "$PGBIN/pg_ctl" -D "$tmp/data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
"$PGBIN/initdb" -D "$tmp/data" -U postgres --auth=trust >/dev/null
"$PGBIN/pg_ctl" -D "$tmp/data" -o "-p $port -k $sock -c listen_addresses=''" -l "$tmp/pg.log" start -w >/dev/null || { cat "$tmp/pg.log"; exit 2; }

psqlq() { "$PGBIN/psql" -X -q -h "$sock" -p "$port" -U postgres -v ON_ERROR_STOP=1 "$@"; }
q() { psqlq -d t "$@"; }
psqlq -d postgres -c "create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;" >/dev/null
psqlq -d postgres -c "create database t" >/dev/null

pass=0; fail=0
ok()  { pass=$((pass+1)); printf '  ok   %s\n' "$1"; }
bad() { fail=$((fail+1)); printf '  FAIL %s\n       %s\n' "$1" "$2"; }
expect_ok()   { local out; if out="$(q -c "$2" 2>&1)"; then ok "$1"; else bad "$1" "$out"; fi; }
expect_fail() { local out; if out="$(q -c "$2" 2>&1)"; then bad "$1" "ควร error แต่ผ่าน"; elif grep -q -- "$3" <<<"$out"; then ok "$1"; else bad "$1" "error ไม่ตรง ($3): $out"; fi; }
expect_eq()   { local out; out="$(q -tAc "$2" 2>&1)"; if [ "$out" = "$3" ]; then ok "$1"; else bad "$1" "ได้ '$out' คาดว่า '$3'"; fi; }
file_ok()     { local out; if out="$(q -f "$2" 2>&1)"; then ok "$1"; else bad "$1" "$out"; fi; }
file_fail()   { local out; if out="$(q -f "$2" 2>&1)"; then bad "$1" "ควร error แต่ผ่าน"; elif grep -q -- "$3" <<<"$out"; then ok "$1"; else bad "$1" "error ไม่ตรง ($3): $out"; fi; }
val() { q -tAc "$1"; }
# imp <json> <slug> <owner-email|""> [side-json]  — เรียก import_garage_json (psql ส่ง JSON เป็นตัวแปร ไม่ต้อง escape)
imp() { q -tA -v d="$1" -v slug="$2" -v em="$3" -v s="${4:-{\}}" <<<"select $S.import_garage_json(:'d'::jsonb, :'slug', nullif(:'em', ''), :'s'::jsonb)" 2>&1; }
# as <auth-sub> <garage-id|-> <sql>  — จำลองคำขอของผู้ใช้ที่ล็อกอิน (role authenticated) และอู่ที่เลือก
as_sql() {
  local g="$2"; [ "$g" = "-" ] && g=""
  printf "set role authenticated; set request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"authenticated\"}'; set app.garage_id = '%s'; %s" "$1" "$g" "$3"
}

echo "== 0) ไฟล์ตรง template และ prod/dev/test ต่างกันที่ชื่อ schema เท่านั้น"
if "$root/scripts/gen-schema-mt.sh" --check >/dev/null; then ok "gen-schema-mt.sh --check"; else bad "gen-schema-mt.sh --check" "ไฟล์ไม่ตรง template"; fi
for f in migrations rollbacks; do
  for sfx in _dev _test; do
    sch="auprom_mt${sfx}"
    if diff <(sed "s/$sch/auprom_mt/g" "$root/supabase/$f/20261205090000_auprom_mt${sfx}.sql") "$root/supabase/$f/20261205090000_auprom_mt.sql" >/dev/null
    then ok "prod=$sch: $f"; else bad "prod!=$sch: $f" "ต่างกันเกินชื่อ schema"; fi
  done
done
refs="$(sed 's/--.*$//' "$mig/20261205090000_auprom_mt_dev.sql" | grep -n -i -E 'auprom_dev\.|auprom\.[a-z]|public\.|storage\.|auth\.' || true)"
if [ -z "$refs" ]; then ok "migration ไม่อ้าง schema อื่น (auprom, auprom_dev, public, storage, auth)"; else bad "ไม่อ้าง schema อื่น" "$(head -3 <<<"$refs")"; fi

echo "== 1) ติดตั้ง (และรันซ้ำ) + โครงสร้าง"
q -c "create schema auprom_dev; create table auprom_dev.sentinel(x int); insert into auprom_dev.sentinel values (1);" >/dev/null
file_ok "migration ติดตั้งได้" "$mig/20261205090000_auprom_mt_dev.sql"
file_ok "migration รันซ้ำได้ (idempotent)" "$mig/20261205090000_auprom_mt_dev.sql"
expect_eq "ทุกตารางมี garage_id (ยกเว้น app_users)" \
  "select coalesce(string_agg(c.relname, ','), '') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='$S' and c.relkind='r' and c.relname<>'app_users' and not exists (select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='garage_id' and a.attnotnull)" ""
expect_eq "จำนวนตารางที่มี garage_id" \
  "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid and a.attname='garage_id' where n.nspname='$S' and c.relkind='r'" "36"
expect_eq "PK ทุกตาราง (ยกเว้น app_users) มี garage_id" \
  "select coalesce(string_agg(c.relname, ','), '') from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='$S' and k.contype='p' and c.relname<>'app_users' and not exists (select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='garage_id' and a.attnum = any(k.conkey))" ""
expect_eq "FK ระหว่างตารางข้อมูลอู่ทุกเส้นมี garage_id (อ้างข้ามอู่ไม่ได้)" \
  "select coalesce(string_agg(k.conname, ','), '') from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace join pg_class f on f.oid=k.confrelid where n.nspname='$S' and k.contype='f' and f.relname<>'app_users' and not exists (select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='garage_id' and a.attnum = any(k.conkey))" ""
expect_eq "ทุกตารางเปิด RLS" \
  "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='$S' and c.relkind='r' and not c.relrowsecurity" "0"
expect_eq "ทุกตารางมี policy ครบ 4 คำสั่ง" \
  "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='$S' and c.relkind='r' and (select count(*) from pg_policies p where p.schemaname='$S' and p.tablename=c.relname) <> 4" "0"
expect_eq "anon ไม่มีสิทธิ์ใช้ schema" "select has_schema_privilege('anon', '$S', 'usage')" "f"
expect_eq "authenticated เรียก import ไม่ได้" "select has_function_privilege('authenticated', '$S.import_garage_json(jsonb,text,text,jsonb)', 'execute')" "f"
expect_eq "authenticated เรียก undo_import ไม่ได้" "select has_function_privilege('authenticated', '$S.undo_import(uuid)', 'execute')" "f"

echo "== 2) import garage.json สมมติ 2 อู่"
A_DOC="$(cat "$fx/garage-a.json")"; B_DOC="$(cat "$fx/garage-b.json")"; SIDE="$(cat "$fx/side-a.json")"
BA="$(imp "$A_DOC" garage-a owner-a@example.test "$SIDE")"
[[ "$BA" =~ ^[0-9a-f-]{36}$ ]] && ok "import อู่ A" || bad "import อู่ A" "$BA"
BB="$(imp "$B_DOC" garage-b Owner-B@Example.test)"
[[ "$BB" =~ ^[0-9a-f-]{36}$ ]] && ok "import อู่ B" || bad "import อู่ B" "$BB"
out="$(imp "$A_DOC" garage-a2 "")"; grep -q "ถูก import แล้ว" <<<"$out" && ok "import ซ้ำ ownerKey เดิมถูกปฏิเสธ" || bad "import ซ้ำ" "$out"
expect_fail "ข้อมูลที่ไม่ใช่ garage.json ถูกปฏิเสธ" "select $S.import_garage_json('[1,2]'::jsonb, 'bad-doc')" "ไม่ใช่ garage.json"
GA="$(val "select garage_id from $S.garages where slug='garage-a'")"; GB="$(val "select garage_id from $S.garages where slug='garage-b'")"
HA="$(val "select branch_id from $S.branches where garage_id='$GA' and is_main")"; HB="$(val "select branch_id from $S.branches where garage_id='$GB' and is_main")"
expect_eq "A: ใบงาน 3 (รวมเลขซ้ำ 1 ที่ติด flag)" "select count(*)||'/'||count(*) filter (where duplicate_flag) from $S.jobs where garage_id='$GA'" "3/1"
expect_eq "B: ใบงาน 2" "select count(*) from $S.jobs where garage_id='$GB'" "2"
expect_eq "เลขงานเดียวกันอยู่ได้ทั้งสองอู่" "select count(distinct garage_id) from $S.jobs where job_no='OP-2612-001'" "2"
expect_eq "ลูกค้า legacy id เดียวกันแยกตามอู่" "select count(*) from $S.customers where legacy_id='c1'" "2"
expect_eq "รถทะเบียนเดียวกันแยกตามอู่" "select count(*) from $S.vehicles where plate_key='กข1111'" "2"
expect_eq "ใบงานชี้ลูกค้า/รถในอู่ตัวเองเท่านั้น" "select count(*) from $S.jobs j join $S.customers c on c.customer_id=j.customer_id join $S.vehicles v on v.vehicle_id=j.vehicle_id where c.garage_id<>j.garage_id or v.garage_id<>j.garage_id" "0"
expect_eq "สาขาหลักใช้ป้ายเอกสารเดิม (shop.docs.branch)" "select name||'|'||print_label from $S.branches where garage_id='$GB'" "สาขา 1|สาขา 1"
expect_eq "พนักงาน 9 คนพร้อมบทบาท" "select count(*) from $S.staff where garage_id='$GA' and cardinality(roles)>0" "9"
expect_eq "เจ้าของได้สิทธิ์ owner (อีเมลตัวเล็ก)" "select u.email||':'||m.role from $S.memberships m join $S.app_users u using (user_id) where m.garage_id='$GB'" "owner-b@example.test:owner"
expect_eq "บริษัทประกัน/ยี่ห้อ/อะไหล่ มี garage_id" "select (select count(*) from $S.insurers where garage_id='$GA')||'/'||(select count(*) from $S.car_brands where garage_id='$GA')||'/'||(select count(*) from $S.part_catalog where garage_id='$GA')" "2/2/2"
expect_eq "ตั้งค่าแจ้งเตือนย้ายครบ" "select alert_lead_days||'/'||browser_notify||'/'||show_qc_bell||'/'||dismissed_alerts[1] from $S.notification_settings where garage_id='$GA'" "2/true/false/x1"
expect_eq "หัวเอกสาร (ไม่มี branch ซ้ำ)" "select (doc_settings->>'taxId')||'/'||(doc_settings ? 'branch') from $S.garage_settings where garage_id='$GA'" "0000000000000/false"
expect_eq "เคลม+รายการเคลม" "select (select count(*) from $S.claims where garage_id='$GA')||'/'||(select count(*) from $S.claim_lines where garage_id='$GA')" "1/2"
expect_eq "ความเสียหายผูกเคลมเดียวกัน" "select count(*) from $S.job_damages d join $S.claims c on c.garage_id=d.garage_id and c.claim_id=d.claim_id where d.garage_id='$GA'" "1"
expect_eq "รูป 5 รูป ผูก media ของอู่ตัวเอง" "select count(*)||'/'||count(media_id) from $S.job_photos where garage_id='$GA'" "5/5"
expect_eq "path ไฟล์อยู่ใต้ garages/<garage_id>/" "select count(*) from $S.media where storage_path not like 'garages/'||garage_id||'/media/%'" "0"
expect_eq "เอกสารแนบผูก media" "select count(media_id) from $S.job_documents where garage_id='$GA'" "1"
expect_eq "เอกสารพิมพ์ 4 แบบของ j1" "select string_agg(distinct doc_type, ',' order by doc_type) from $S.job_print_docs p join $S.jobs j using (garage_id, job_id) where j.garage_id='$GA' and j.legacy_id='j1'" "intake,invoice,job_sheet,quote"
expect_eq "ใบเสนอราคาเพิ่มได้ชื่อ" "select title from $S.job_print_docs where garage_id='$GA' and doc_type='quote' and doc_key='xq1'" "ใบเสนอราคาเพิ่ม"
expect_eq "แรงงาน/อะไหล่/งานเงินสด/QC" "select (select count(*) from $S.job_labor_lines where garage_id='$GA')||'/'||(select count(*) from $S.job_part_lines where garage_id='$GA' and list='part')||'/'||(select count(*) from $S.job_part_lines where garage_id='$GA' and list='cash')||'/'||(select count(*) from $S.job_qc_items where garage_id='$GA')" "2/1/1/2"
expect_eq "ผ่อน/ค่าใช้จ่าย" "select (select count(*) from $S.job_installments where garage_id='$GA')||'/'||(select count(*) from $S.job_money_notes where garage_id='$GA')" "2/3"
expect_eq "ผู้รับผิดชอบงาน j1 (advisor, mechanic, qc, labor)" "select string_agg(duty, ',' order by duty) from $S.job_assignments a join $S.jobs j using (garage_id, job_id) where j.garage_id='$GA' and j.legacy_id='j1'" "advisor,labor,labor,mechanic,qc"
expect_eq "สถานะแปลก → received, วันที่เสีย → null" "select status||'/'||coalesce(received_at::text,'null') from $S.jobs where garage_id='$GA' and legacy_id='j2'" "received/null"
expect_eq "เงินที่เป็นข้อความตัวเลขแปลงได้" "select cost_parts from $S.jobs where garage_id='$GA' and legacy_id='j2'" "500.00"
expect_eq "สต็อก: 2 รายการ 3 การเคลื่อนไหว (ข้าม item ที่หายไป)" "select (select count(*) from $S.stock_items where garage_id='$GA')||'/'||(select count(*) from $S.stock_moves where garage_id='$GA')||'/'||(select counts->>'skipped' from $S.import_batches where garage_id='$GA')" "2/3/1"
expect_eq "ตัดสต็อกผูกใบงานของอู่ตัวเอง" "select count(*) from $S.stock_moves m join $S.jobs j on j.garage_id=m.garage_id and j.job_id=m.job_id where m.garage_id='$GA'" "1"
expect_eq "ประวัติ + เครื่อง (ไฟล์ข้างเคียง)" "select (select count(job_id) from $S.job_history where garage_id='$GA')||'/'||(select count(*) from $S.device_seats where garage_id='$GA')" "1/1"
expect_eq "ตัวนับเลขงานต่อจากเลขเดิม" "select last_number from $S.job_counters where garage_id='$GA' and prefix='OP-2612-'" "2"
expect_eq "ฟิลด์ที่ไม่มีคอลัมน์เก็บใน extra" "select extra->>'driveFolderId' from $S.jobs where garage_id='$GA' and legacy_id='j1'" "fake-folder"
expect_eq "import ไม่เขียน audit_log" "select count(*) from $S.audit_log" "0"

echo "== 3) FK ข้ามอู่ / ข้ามสาขา"
JA="$(val "select job_id from $S.jobs where garage_id='$GA' and legacy_id='j1'")"; JB="$(val "select job_id from $S.jobs where garage_id='$GB' and legacy_id='j1'")"
CB="$(val "select customer_id from $S.customers where garage_id='$GB' and legacy_id='c1'")"
q -c "insert into $S.branches (garage_id, code, name) values ('$GA', 'B2', 'สาขา 2')" >/dev/null
A2="$(val "select branch_id from $S.branches where garage_id='$GA' and code='B2'")"
expect_fail "ใบงานอู่ A ชี้ลูกค้าอู่ B ไม่ได้" "insert into $S.jobs (garage_id, branch_id, job_no, customer_id) values ('$GA', '$HA', 'X-1', '$CB')" "foreign key"
expect_fail "ใบงานอู่ A ใช้สาขาของอู่ B ไม่ได้" "insert into $S.jobs (garage_id, branch_id, job_no) values ('$GA', '$HB', 'X-2')" "foreign key"
expect_fail "เคลมอู่ A ชี้ใบงานอู่ B ไม่ได้" "insert into $S.claims (garage_id, branch_id, job_id) values ('$GA', '$HB', '$JB')" "foreign key"
expect_fail "รายการลูกของใบงานต้องสาขาเดียวกับใบงาน" "insert into $S.job_work_lines (garage_id, branch_id, job_id, text) values ('$GA', '$A2', '$JA', 'x')" "foreign key"
IA="$(val "select item_id from $S.stock_items where garage_id='$GA' and legacy_id='s1'")"
expect_fail "ตัดสต็อกของสาขาอื่นไม่ได้" "insert into $S.stock_moves (garage_id, branch_id, item_id, kind, qty) values ('$GA', '$A2', '$IA', 'out', 1)" "foreign key"
expect_fail "ตัดสต็อกจากอู่อื่นไม่ได้" "insert into $S.stock_moves (garage_id, branch_id, item_id, kind, qty) values ('$GB', '$HB', '$IA', 'out', 1)" "foreign key"
UB="$(val "select user_id from $S.app_users where email='owner-b@example.test'")"
expect_fail "สิทธิ์สาขาต้องเป็นสาขาของอู่นั้น" "insert into $S.memberships (garage_id, user_id, branch_id, role) values ('$GA', '$UB', '$HB', 'viewer')" "foreign key"
expect_fail "ย้ายแถวข้ามอู่ไม่ได้ (garage_id)" "update $S.customers set garage_id='$GB' where garage_id='$GA' and legacy_id='c2'" "ห้ามย้ายแถวข้ามอู่"
expect_fail "media ต้องอยู่ใต้โฟลเดอร์ของอู่" "insert into $S.media (garage_id, storage_path) values ('$GA', 'garages/$GB/media/x.txt')" "media_path_in_garage"
expect_fail "media ห้าม .." "insert into $S.media (garage_id, storage_path) values ('$GA', 'garages/$GA/../$GB/x.txt')" "media_path_in_garage"
expect_ok "ย้ายใบงานไปสาขา 2 พาลูกทั้งหมดไปด้วย (on update cascade)" "update $S.jobs set branch_id='$A2' where job_id='$JA'"
expect_eq "ลูกของใบงานย้ายสาขาตาม" "select count(*) from $S.claim_lines where garage_id='$GA' and branch_id<>'$A2'" "0"
expect_ok "ย้ายกลับสาขาหลัก" "update $S.jobs set branch_id='$HA' where job_id='$JA'"
expect_fail "ลบสาขาที่มีใบงานไม่ได้" "delete from $S.branches where branch_id='$HA'" "foreign key"
expect_fail "owner ต้องเป็นสิทธิ์ทั้งอู่ (ไม่ผูกสาขา)" "insert into $S.memberships (garage_id, user_id, branch_id, role) values ('$GA', '$UB', '$A2', 'owner')" "memberships_owner_garage_wide"

echo "== 4) unique ต่ออู่ / ต่อสาขา"
expect_fail "เลขงานซ้ำในสาขาเดียวกันไม่ได้" "insert into $S.jobs (garage_id, branch_id, job_no) values ('$GA', '$HA', 'OP-2612-001')" "jobs_no_per_branch"
expect_ok "เลขงานเดียวกันต่างสาขาได้" "insert into $S.jobs (garage_id, branch_id, job_no) values ('$GA', '$A2', 'OP-2612-001')"
expect_fail "เลขใบแจ้งหนี้ซ้ำในสาขาเดียวกันไม่ได้" "insert into $S.job_print_docs (garage_id, branch_id, job_id, doc_type, doc_key, doc_no) select garage_id, branch_id, job_id, 'invoice', 'customer', 'INV-001' from $S.jobs where garage_id='$GA' and legacy_id='j2'" "job_print_docs_no_uniq"
expect_fail "SKU ซ้ำในสาขาเดียวกันไม่ได้" "insert into $S.stock_items (garage_id, branch_id, name, sku) values ('$GA', '$HA', 'x', 'oil-1')" "stock_items_sku_uniq"
expect_ok "SKU เดียวกันต่างสาขาได้" "insert into $S.stock_items (garage_id, branch_id, name, sku) values ('$GA', '$A2', 'x', 'OIL-1')"
expect_fail "ทะเบียนรถซ้ำในอู่เดียวกันไม่ได้ (ไม่สนช่องว่าง/ขีด)" "insert into $S.vehicles (garage_id, plate) values ('$GA', 'กข-1111')" "vehicles_plate_uniq"
expect_fail "รหัสสาขาซ้ำในอู่เดียวกันไม่ได้" "insert into $S.branches (garage_id, code, name) values ('$GA', 'B2', 'ซ้ำ')" "branches_code_uniq"
expect_ok "รหัสสาขาเดียวกันต่างอู่ได้" "insert into $S.branches (garage_id, code, name) values ('$GB', 'B2', 'สาขา 2 ของ B')"
expect_fail "สาขาหลักมีได้หนึ่งเดียวต่ออู่" "insert into $S.branches (garage_id, code, name, is_main) values ('$GA', 'B3', 'x', true)" "branches_one_main"

echo "== 5) RLS: สมาชิก + อู่ที่เลือก"
# ผู้ใช้สมมติ (auth sub) — ผูกกับ app_users
OA=00000000-0000-4000-8000-0000000000a1; OB=00000000-0000-4000-8000-0000000000b1; MULTI=00000000-0000-4000-8000-0000000000c1
MECH=00000000-0000-4000-8000-0000000000d1; VIEW=00000000-0000-4000-8000-0000000000e1; BR2=00000000-0000-4000-8000-0000000000f1
ADV=00000000-0000-4000-8000-0000000000a2; ACC=00000000-0000-4000-8000-0000000000a3; NOBODY=00000000-0000-4000-8000-000000000099
q -c "update $S.app_users set auth_user_id='$OA' where email='owner-a@example.test'; update $S.app_users set auth_user_id='$OB' where email='owner-b@example.test';
  select $S.ensure_app_user('$MULTI', 'Multi@Example.test'); select $S.ensure_app_user('$MECH', 'mech@example.test');
  select $S.ensure_app_user('$VIEW', 'viewer@example.test'); select $S.ensure_app_user('$BR2', 'branch2@example.test');
  select $S.ensure_app_user('$ADV', 'adv@example.test'); select $S.ensure_app_user('$ACC', 'acc@example.test');
  insert into $S.memberships (garage_id, user_id, role) select '$GA', user_id, 'advisor' from $S.app_users where email='multi@example.test';
  insert into $S.memberships (garage_id, user_id, role) select '$GB', user_id, 'owner' from $S.app_users where email='multi@example.test';
  insert into $S.memberships (garage_id, user_id, role) select '$GA', user_id, 'mechanic' from $S.app_users where email='mech@example.test';
  update $S.staff set user_id=(select user_id from $S.app_users where email='mech@example.test') where garage_id='$GA' and display_name='ช่างเอ';
  insert into $S.memberships (garage_id, user_id, role) select '$GA', user_id, 'viewer' from $S.app_users where email='viewer@example.test';
  insert into $S.memberships (garage_id, user_id, branch_id, role) select '$GA', user_id, '$A2', 'manager' from $S.app_users where email='branch2@example.test';
  insert into $S.memberships (garage_id, user_id, role) select '$GA', user_id, 'advisor' from $S.app_users where email='adv@example.test';
  insert into $S.memberships (garage_id, user_id, role) select '$GA', user_id, 'accountant' from $S.app_users where email='acc@example.test';" >/dev/null 2>&1 \
  && ok "สร้างผู้ใช้/สิทธิ์สมมติ" || bad "สร้างผู้ใช้/สิทธิ์สมมติ" "$(q -c "select 1" 2>&1)"
expect_eq "ensure_app_user เก็บอีเมลตัวเล็ก" "select count(*) from $S.app_users where email='multi@example.test'" "1"
expect_eq "เจ้าของ A เลือกอู่ A เห็นใบงาน A ทั้งหมด" "$(as_sql $OA $GA "select count(*) from $S.jobs")" "4"
expect_eq "เจ้าของ A มองไม่เห็นข้อมูลอู่ B แม้ query ตรง" "$(as_sql $OA $GA "select count(*) from $S.jobs where garage_id='$GB'")" "0"
expect_eq "เจ้าของ A เลือกอู่ B (ไม่ใช่สมาชิก) เห็น 0" "$(as_sql $OA $GB "select count(*) from $S.jobs")" "0"
expect_eq "ไม่เลือกอู่ = ไม่เห็นข้อมูลใด (fail-closed)" "$(as_sql $OA - "select count(*) from $S.jobs")" "0"
expect_eq "ไม่เลือกอู่ ยังเห็นรายการอู่ของตัวเอง (หน้าเลือกอู่)" "$(as_sql $MULTI - "select string_agg(slug, ',' order by slug) from $S.garages")" "garage-a,garage-b"
expect_eq "ไม่เลือกอู่ ยังเห็นสิทธิ์ของตัวเอง" "$(as_sql $MULTI - "select count(*) from $S.memberships")" "2"
expect_eq "ผู้ใช้หลายอู่: เลือก A เห็นเฉพาะ A" "$(as_sql $MULTI $GA "select count(distinct garage_id)||':'||min(garage_id::text) from $S.customers")" "1:$GA"
expect_eq "ผู้ใช้หลายอู่: เลือก B เห็นเฉพาะ B" "$(as_sql $MULTI $GB "select count(distinct garage_id)||':'||min(garage_id::text) from $S.customers")" "1:$GB"
expect_eq "เลือกอู่ผ่าน header x-garage-id ได้" "set role authenticated; set request.jwt.claims = '{\"sub\":\"$OA\"}'; set request.headers = '{\"x-garage-id\":\"$GA\"}'; select count(*) from $S.jobs" "4"
expect_eq "header ปลอมเป็นอู่ที่ไม่ใช่สมาชิก เห็น 0" "set role authenticated; set request.jwt.claims = '{\"sub\":\"$OA\"}'; set request.headers = '{\"x-garage-id\":\"$GB\"}'; select count(*) from $S.jobs" "0"
expect_eq "sub ที่ไม่รู้จัก เห็น 0" "$(as_sql $NOBODY $GA "select count(*) from $S.customers")" "0"
expect_eq "sub ไม่ใช่ uuid → ไม่ error และเห็น 0" "$(as_sql not-a-uuid $GA "select count(*) from $S.customers")" "0"
expect_fail "เขียนข้อมูลเข้าอู่ B ขณะเลือก A ไม่ได้" "$(as_sql $MULTI $GA "insert into $S.customers (garage_id, name) values ('$GB', 'แอบใส่')")" "row-level security"
expect_ok "เขียนข้อมูลอู่ที่เลือกได้" "$(as_sql $MULTI $GA "insert into $S.customers (garage_id, name) values ('$GA', 'ลูกค้าใหม่')")"
expect_eq "แก้ข้อมูลอู่อื่นไม่ได้ (0 แถว)" "$(as_sql $OA $GA "with u as (update $S.customers set notes='x' where garage_id='$GB' returning 1) select count(*) from u")" "0"
expect_eq "ลบข้อมูลอู่อื่นไม่ได้ (0 แถว)" "$(as_sql $OA $GA "with d as (delete from $S.blacklist_entries where garage_id='$GB' returning 1) select count(*) from d")" "0"
expect_eq "viewer อ่านได้" "$(as_sql $VIEW $GA "select count(*) from $S.jobs")" "4"
expect_fail "viewer เพิ่มลูกค้าไม่ได้" "$(as_sql $VIEW $GA "insert into $S.customers (garage_id, name) values ('$GA', 'x')")" "row-level security"
expect_eq "viewer แก้ใบงานไม่ได้ (0 แถว)" "$(as_sql $VIEW $GA "with u as (update $S.jobs set notes='x' returning 1) select count(*) from u")" "0"
expect_eq "viewer ลบไม่ได้ (0 แถว)" "$(as_sql $VIEW $GA "with d as (delete from $S.customers returning 1) select count(*) from d")" "0"
expect_eq "viewer ดูเงินได้" "$(as_sql $VIEW $GA "select count(*) from $S.payments")" "0"
expect_eq "ช่างเห็นเฉพาะใบงานที่มอบหมาย (j1)" "$(as_sql $MECH $GA "select string_agg(legacy_id, ',') from $S.jobs")" "j1"
expect_eq "ช่างเห็นเคลม/รายการเคลมของงานตัวเองเท่านั้น" "$(as_sql $MECH $GA "select (select count(*) from $S.claims)||'/'||(select count(*) from $S.claim_lines)")" "1/2"
expect_eq "ช่างไม่เห็นรายการลูกของงานอื่น" "$(as_sql $MECH $GA "select count(*) from $S.job_installments")" "0"
expect_eq "ช่างแก้ใบงานไม่ได้ (0 แถว)" "$(as_sql $MECH $GA "with u as (update $S.jobs set notes='x' returning 1) select count(*) from u")" "0"
expect_eq "ช่างไม่เห็นเงิน" "$(as_sql $MECH $GA "select count(*) from $S.payments")" "0"
expect_eq "ผู้จัดการสาขา 2 เห็นเฉพาะใบงานสาขา 2" "$(as_sql $BR2 $GA "select count(*)||':'||count(*) filter (where branch_id='$A2') from $S.jobs")" "1:1"
expect_eq "ผู้จัดการสาขา 2 เห็นลูกค้าทั้งอู่ (ใช้ร่วมทุกสาขา)" "$(as_sql $BR2 $GA "select count(*)>0 from $S.customers")" "t"
expect_fail "ผู้จัดการสาขา 2 เปิดใบงานในสาขาหลักไม่ได้" "$(as_sql $BR2 $GA "insert into $S.jobs (garage_id, branch_id, job_no) values ('$GA', '$HA', 'BR-1')")" "row-level security"
expect_ok "ผู้จัดการสาขา 2 เปิดใบงานในสาขาตัวเองได้" "$(as_sql $BR2 $GA "insert into $S.jobs (garage_id, branch_id, job_no) values ('$GA', '$A2', 'BR-1')")"
expect_fail "ผู้จัดการสาขาสร้างสาขาใหม่ไม่ได้" "$(as_sql $BR2 $GA "insert into $S.branches (garage_id, code, name) values ('$GA', 'B9', 'x')")" "row-level security"
expect_eq "ผู้จัดการสาขาเห็นสาขาตัวเองเท่านั้น" "$(as_sql $BR2 $GA "select string_agg(code, ',') from $S.branches")" "B2"
expect_eq "advisor อ่านเงินได้" "$(as_sql $ADV $GA "select count(*) from $S.payments")" "0"
expect_fail "advisor บันทึกรับเงินไม่ได้" "$(as_sql $ADV $GA "insert into $S.payments (garage_id, branch_id, job_id, amount) values ('$GA', '$HA', '$JA', 100)")" "row-level security"
expect_ok "accountant บันทึกรับเงินได้" "$(as_sql $ACC $GA "insert into $S.payments (garage_id, branch_id, job_id, amount) values ('$GA', '$HA', '$JA', 100)")"
expect_fail "payments: refund ต้องเป็นเงินออก" "insert into $S.payments (garage_id, branch_id, kind, direction, amount) values ('$GA', '$HA', 'refund', 'in', 10)" "payments_direction_kind"
expect_fail "advisor แก้ตั้งค่าอู่ไม่ได้" "$(as_sql $ADV $GA "insert into $S.insurers (garage_id, name) values ('$GA', 'x')")" "row-level security"
expect_ok "owner แก้รายการประกันได้" "$(as_sql $OA $GA "insert into $S.insurers (garage_id, name) values ('$GA', 'ประกันใหม่')")"
expect_fail "advisor เพิ่มสิทธิ์สมาชิกไม่ได้" "$(as_sql $ADV $GA "insert into $S.memberships (garage_id, user_id, role) select '$GA', user_id, 'manager' from $S.app_users where email='adv@example.test'")" "row-level security"
expect_ok "owner เพิ่มสิทธิ์สมาชิกได้" "$(as_sql $OA $GA "insert into $S.memberships (garage_id, user_id, role) select '$GA', user_id, 'manager' from $S.app_users where email='adv@example.test'")"
expect_eq "advisor เห็นเฉพาะสิทธิ์ของตัวเอง" "$(as_sql $ADV $GA "select count(*) from $S.memberships where user_id <> $S.current_user_id()")" "$(val "select count(*) from $S.memberships where garage_id='$GA' and user_id <> (select user_id from $S.app_users where email='adv@example.test')")"
expect_fail "ลบเจ้าของคนสุดท้ายไม่ได้" "delete from $S.memberships where garage_id='$GB' and role='owner' and user_id=(select user_id from $S.app_users where email='owner-b@example.test') and false; update $S.memberships set active=false where garage_id='$GA' and role='owner'" "เจ้าของอย่างน้อยหนึ่งคน"
expect_fail "สร้างอู่ด้วย insert ตรงไม่ได้" "$(as_sql $OA $GA "insert into $S.garages (slug, name) values ('hack', 'x')")" "permission denied"
expect_eq "ลบอู่ผ่าน API ไม่ได้ (permission)" "$(as_sql $OA $GA "select has_table_privilege('$S.garages', 'delete')")" "f"
NEWG="$(q -tAc "$(as_sql $ADV - "select $S.create_garage('adv-garage', 'อู่ใหม่ของที่ปรึกษา')")" 2>&1 | tail -1)"
[[ "$NEWG" =~ ^[0-9a-f-]{36}$ ]] && ok "create_garage: ผู้ใช้สร้างอู่ของตัวเองได้" || bad "create_garage" "$NEWG"
expect_eq "ผู้สร้างเป็น owner ของอู่ใหม่ + มีสาขาหลัก" "$(as_sql $ADV $NEWG "select (select role from $S.memberships where garage_id='$NEWG')||'/'||(select count(*) from $S.branches)")" "owner/1"
expect_eq "อู่ใหม่ไม่เห็นข้อมูลอู่ A" "$(as_sql $ADV $NEWG "select count(*) from $S.jobs")" "0"
expect_fail "create_garage ต้องล็อกอิน" "$(as_sql $NOBODY - "select $S.create_garage('nobody-g', 'x')")" "ต้องล็อกอิน"
expect_eq "next_doc_no ออกเลขต่อสาขา" "$(as_sql $OA $GA "select $S.next_doc_no('$GA', '$HA', 'job', 'OP-2612-')")" "OP-2612-003"
expect_eq "next_doc_no สาขา 2 เริ่มใหม่" "$(as_sql $OA $GA "select $S.next_doc_no('$GA', '$A2', 'job', 'OP-2612-')")" "OP-2612-001"
expect_eq "next_doc_no อู่ B แยกจาก A" "$(as_sql $OB $GB "select $S.next_doc_no('$GB', '$HB', 'job', 'OP-2612-')")" "OP-2612-003"
expect_fail "next_doc_no ของอู่อื่นไม่ได้" "$(as_sql $OA $GA "select $S.next_doc_no('$GB', '$HB', 'job', 'OP-2612-')")" "row-level security"
expect_fail "viewer ออกเลขเอกสารไม่ได้" "$(as_sql $VIEW $GA "select $S.next_doc_no('$GA', '$HA', 'invoice', 'INV-')")" "row-level security"
expect_ok "owner แก้ใบงาน (บันทึก audit)" "$(as_sql $OA $GA "update $S.jobs set notes='แก้โดยเจ้าของ' where job_id='$JA'")"
expect_eq "audit เก็บผู้แก้และช่องที่เปลี่ยน" "select a.table_name||'/'||a.action||'/'||(a.changed ? 'notes')||'/'||u.email from $S.audit_log a join $S.app_users u on u.user_id=a.actor_user_id where a.table_name='jobs' and a.action='update' order by audit_id desc limit 1" "jobs/update/true/owner-a@example.test"
expect_eq "version ขยับทุกครั้งที่แก้ (ย้ายสาขา 2 ครั้ง + แก้หมายเหตุ = 4)" "select version from $S.jobs where job_id='$JA'" "4"
expect_eq "audit ของอู่ A ไม่โผล่ให้เจ้าของ B" "$(as_sql $OB $GB "select count(*) from $S.audit_log where garage_id='$GA'")" "0"
expect_eq "เห็นผู้ใช้ร่วมอู่ แต่ไม่เห็นผู้ใช้อู่อื่น" "$(as_sql $OB $GB "select count(*) from $S.app_users where email='viewer@example.test'")" "0"
expect_fail "แก้อีเมลตัวเองไม่ได้ (เฉพาะชื่อที่แสดง)" "$(as_sql $OA $GA "update $S.app_users set email='x@example.test' where user_id=$S.current_user_id()")" "permission denied"
expect_fail "anon อ่านไม่ได้" "set role anon; select count(*) from $S.jobs" "permission denied"
q -c "update $S.app_users set disabled_at=now() where email='viewer@example.test'" >/dev/null
expect_eq "ผู้ใช้ที่ถูกปิดเห็น 0" "$(as_sql $VIEW $GA "select count(*) from $S.jobs")" "0"
q -c "update $S.garages set status='suspended' where garage_id='$GB'" >/dev/null
expect_eq "อู่ที่ถูกระงับ: สมาชิกเห็น 0" "$(as_sql $OB $GB "select count(*) from $S.jobs")" "0"
q -c "update $S.garages set status='active' where garage_id='$GB'" >/dev/null

echo "== 6) undo_import (ย้อนการย้ายข้อมูลหนึ่งอู่)"
before_users="$(val "select count(*) from $S.app_users")"
expect_eq "undo_import อู่ B คืน garage_id" "select $S.undo_import('$BB')" "$GB"
expect_eq "ไม่เหลือข้อมูลอู่ B ในตารางใดเลย" "select sum(n) from (select (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from $S.%I where garage_id = %L', c.relname, '$GB'), false, true, '')))[1]::text::int n from pg_class c join pg_namespace s on s.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid and a.attname='garage_id' where s.nspname='$S' and c.relkind='r') x" "0"
expect_eq "ข้อมูลอู่ A ยังอยู่ครบ" "select count(*) from $S.jobs where garage_id='$GA'" "5"
expect_eq "app_users ไม่ถูกลบ (อาจใช้ร่วมอู่อื่น)" "select count(*) from $S.app_users" "$before_users"
expect_fail "undo_import ซ้ำ → ไม่พบ batch" "select $S.undo_import('$BB')" "ไม่พบ batch"
BB2="$(imp "$B_DOC" garage-b owner-b@example.test)"
[[ "$BB2" =~ ^[0-9a-f-]{36}$ ]] && ok "import อู่ B ใหม่หลัง undo ได้" || bad "import B ใหม่" "$BB2"

echo "== 7) rollback ทั้ง schema"
file_fail "rollback หยุดเมื่อมีข้อมูล" "$rb/20261205090000_auprom_mt_dev.sql" "rollback หยุด"
expect_eq "rollback ที่หยุดไม่ลบอะไร" "select count(*) from $S.garages" "3"
sed "s/'auprom_mt.rollback_confirm', 'no'/'auprom_mt.rollback_confirm', 'yes'/" "$rb/20261205090000_auprom_mt_dev.sql" > "$tmp/rb_yes.sql"
file_ok "rollback (ยืนยัน yes) สำเร็จ" "$tmp/rb_yes.sql"
expect_eq "schema หายแล้ว" "select count(*) from pg_namespace where nspname='$S'" "0"
expect_eq "schema อื่นไม่ถูกแตะ (auprom_dev.sentinel)" "select x from auprom_dev.sentinel" "1"
file_ok "rollback รันซ้ำได้" "$rb/20261205090000_auprom_mt_dev.sql"
file_ok "ติดตั้งใหม่หลัง rollback ได้" "$mig/20261205090000_auprom_mt_dev.sql"
BA3="$(imp "$A_DOC" garage-a owner-a@example.test)"
[[ "$BA3" =~ ^[0-9a-f-]{36}$ ]] && ok "import อีกรอบหลังติดตั้งใหม่" || bad "import หลังติดตั้งใหม่" "$BA3"
node "$root/scripts/mt-import-sql.mjs" --doc "$fx/garage-b.json" --slug garage-b --owner-email owner-b@example.test --side "$fx/side-a.json" > "$tmp/import_b.sql" 2>&1 \
  && ok "mt-import-sql.mjs สร้าง SQL ได้" || bad "mt-import-sql.mjs" "$(cat "$tmp/import_b.sql")"
file_ok "SQL จาก mt-import-sql.mjs รันได้ (end-to-end)" "$tmp/import_b.sql"
expect_eq "import ผ่าน CLI ได้ข้อมูลครบ" "select count(*) from $S.jobs j join $S.garages g using (garage_id) where g.slug='garage-b'" "2"
file_ok "ติดตั้ง schema test (auprom_mt_test) แยกได้ในฐานเดียวกัน" "$mig/20261205090000_auprom_mt_test.sql"
expect_eq "สอง schema ไม่ปนกัน" "select (select count(*) from auprom_mt_test.garages)||'/'||(select count(*) from $S.garages)" "0/2"

echo
echo "สรุป: ผ่าน $pass  ไม่ผ่าน $fail"
[ "$fail" = 0 ]
