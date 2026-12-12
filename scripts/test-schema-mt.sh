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
# rec <garage.json> <garage-id> <side-json> [tamper-sql] — เรียก reconcile_garage_json คืนชื่อการตรวจที่ไม่ตรง (ว่าง = ตรงทุกข้อ)
#   tamper-sql (ไม่บังคับ) รันใน transaction แล้ว rollback เพื่อจำลองข้อมูลที่ย้ายแล้วเพี้ยน
#   ตัวแปร ACCEPT=true ยอมรับรายการที่ import ข้าม (ข้อมูลสมมติ A ตั้งใจใส่ข้อมูลเสียไว้ 1 รายการ)
rec() { q -tA -v d="$1" -v g="$2" -v s="${3:-{\}}" -v acc="${ACCEPT:-false}" <<<"begin; ${4:-select 1 where false;} select check_name from $S.reconcile_garage_json(:'d'::jsonb, :'g'::uuid, :'s'::jsonb, :'acc'::boolean) where not ok; rollback;" 2>&1; }
# recf <doc-file> <garage-id> <side-file> [tamper-sql] — เหมือน rec แต่อ่านไฟล์ (ข้อมูลขนาดใหญ่เกินขนาดอาร์กิวเมนต์)
recf() { q -tA -v g="$2" -v acc="${ACCEPT:-false}" <<<"\\set d `cat $1`
\\set s `cat $3`
begin; ${4:-select 1 where false;} select check_name from $S.reconcile_garage_json(:'d'::jsonb, :'g'::uuid, :'s'::jsonb, :'acc'::boolean) where not ok; rollback;" 2>&1; }
expect_str() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "ได้ '$2' คาดว่า '$3'"; fi; }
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
for f in migrations rollbacks; do
  if diff <(sed -e "s/auprom_mt_demo/auprom_mt/g" -e "s/auprom_demo_rls/authenticated/g" "$root/supabase/$f/20261205090000_auprom_mt_demo.sql") "$root/supabase/$f/20261205090000_auprom_mt.sql" >/dev/null
  then ok "prod=demo: $f ต่างกันแค่ชื่อ schema และ role RLS (auprom_demo_rls)"; else bad "prod!=demo: $f" "ต่างกันเกินชื่อ schema/role"; fi
done
expect_str "demo ไม่ให้สิทธิ์ role authenticated ของ Supabase เลย (ไม่เปิดผ่าน Data API)" "$(grep -c -w authenticated "$root/supabase/migrations/20261205090000_auprom_mt_demo.sql")" "0"
refs="$(sed 's/--.*$//' "$mig/20261205090000_auprom_mt_dev.sql" | grep -n -i -E 'auprom_dev\.|auprom\.[a-z]|public\.|storage\.|auth\.' || true)"
if [ -z "$refs" ]; then ok "migration ไม่อ้าง schema อื่น (auprom, auprom_dev, public, storage, auth)"; else bad "ไม่อ้าง schema อื่น" "$(head -3 <<<"$refs")"; fi

echo "== 1) ติดตั้ง (และรันซ้ำ) + โครงสร้าง"
q -c "create schema auprom_dev; create table auprom_dev.sentinel(x int); insert into auprom_dev.sentinel values (1);" >/dev/null
file_ok "migration ติดตั้งได้" "$mig/20261205090000_auprom_mt_dev.sql"
file_ok "migration รันซ้ำได้ (idempotent)" "$mig/20261205090000_auprom_mt_dev.sql"
expect_eq "ทุกตารางมี garage_id (ยกเว้น app_users, platform_admins, platform_audit ซึ่งเป็นระดับแพลตฟอร์ม)" \
  "select coalesce(string_agg(c.relname, ','), '') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='$S' and c.relkind='r' and c.relname not in ('app_users','platform_admins','platform_audit') and not exists (select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='garage_id' and a.attnotnull)" ""
expect_eq "จำนวนตารางที่มี garage_id (รวม platform_snapshots)" \
  "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid and a.attname='garage_id' where n.nspname='$S' and c.relkind='r'" "48"
expect_eq "PK ทุกตาราง (ยกเว้น app_users, platform_admins) มี garage_id" \
  "select coalesce(string_agg(c.relname, ','), '') from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='$S' and k.contype='p' and c.relname not in ('app_users','platform_admins','platform_audit') and not exists (select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='garage_id' and a.attnum = any(k.conkey))" ""
expect_eq "FK ระหว่างตารางข้อมูลอู่ทุกเส้นมี garage_id (อ้างข้ามอู่ไม่ได้)" \
  "select coalesce(string_agg(k.conname, ','), '') from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace join pg_class f on f.oid=k.confrelid where n.nspname='$S' and k.contype='f' and f.relname<>'app_users' and not exists (select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='garage_id' and a.attnum = any(k.conkey))" ""
expect_eq "ทุกตารางเปิด RLS" \
  "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='$S' and c.relkind='r' and not c.relrowsecurity" "0"
expect_eq "ทุกตารางมี policy ครบ 4 คำสั่ง" \
  "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='$S' and c.relkind='r' and (select count(*) from pg_policies p where p.schemaname='$S' and p.tablename=c.relname) <> 4" "0"
expect_eq "anon ไม่มีสิทธิ์ใช้ schema" "select has_schema_privilege('anon', '$S', 'usage')" "f"
expect_eq "authenticated เรียก import ไม่ได้" "select has_function_privilege('authenticated', '$S.import_garage_json(jsonb,text,text,jsonb)', 'execute')" "f"
expect_eq "authenticated เรียก undo_import ไม่ได้" "select has_function_privilege('authenticated', '$S.undo_import(uuid)', 'execute')" "f"
expect_eq "authenticated เรียก reconcile ไม่ได้" "select has_function_privilege('authenticated', '$S.reconcile_garage_json(jsonb,uuid,jsonb,boolean)', 'execute')" "f"
expect_eq "authenticated แต่งตั้ง platform admin เองไม่ได้ (grant/revoke)" "select has_function_privilege('authenticated', '$S.grant_platform_admin(text,text)', 'execute') or has_function_privilege('authenticated', '$S.revoke_platform_admin(text)', 'execute')" "f"
expect_eq "authenticated เขียนตาราง platform_admins ไม่ได้" "select has_table_privilege('authenticated', '$S.platform_admins', 'insert') or has_table_privilege('authenticated', '$S.platform_admins', 'update') or has_table_privilege('authenticated', '$S.platform_admins', 'delete')" "f"
expect_eq "ตาราง platform_admins ไม่มี garage_id (ระดับแพลตฟอร์ม)" "select count(*) from information_schema.columns where table_schema='$S' and table_name='platform_admins' and column_name='garage_id'" "0"

echo "== 2) import garage.json สมมติ 2 อู่"
# บรรทัดเคลม l2 ใช้เลข no ซ้ำกับ l1 (เหมือนข้อมูลจริง: ค่าแรง/อะไหล่เริ่มเลข 1 ทั้งคู่) เพื่อเทสต์ว่าคงลำดับต้นทาง
A_DOC="$(node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); for (const j of d.jobs) for (const c of j.claims||[]) for (const l of c.lines||[]) if (l.id==="l2") l.no=1; process.stdout.write(JSON.stringify(d))' "$fx/garage-a.json")"; B_DOC="$(cat "$fx/garage-b.json")"; SIDE="$(cat "$fx/side-a.json")"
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
expect_eq "รายการเคลมคงลำดับต้นทางแม้เลข no ซ้ำ (position)" "select string_agg(e->>'id', ',' order by o) from jsonb_array_elements((select $S._export_claim(c) from $S.claims c where garage_id='$GA' and legacy_id='k1')->'lines') with ordinality x(e,o)" "l1,l2"
expect_eq "claim_lines.position = ลำดับใน garage.json" "select string_agg(legacy_id||':'||position, ',' order by position) from $S.claim_lines where garage_id='$GA'" "l1:1,l2:2"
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

echo "== 2b) reconcile: เทียบ garage.json กับแถวที่ import (นับ + checksum) และจับข้อมูลเพี้ยน"
expect_str "reconcile อู่ A ที่ import ข้ามข้อมูลเสีย 1 รายการ: โหมดเข้มงวดต้องรายงาน" "$(rec "$A_DOC" "$GA" "$SIDE" | tr '\n' ';')" "สต็อกการเคลื่อนไหวที่ถูกข้าม (item หาย/จำนวนผิด) (ต้องเป็น 0 เว้นแต่ยอมรับการข้าม);"
export ACCEPT=true
expect_str "reconcile อู่ A (พร้อมไฟล์ข้างเคียง, ยอมรับรายการที่ข้าม): ตรงทุกข้อ" "$(rec "$A_DOC" "$GA" "$SIDE" | tr '\n' ';')" ""
expect_str "reconcile อู่ B: ตรงทุกข้อ" "$(rec "$B_DOC" "$GB" | tr '\n' ';')" ""
expect_fail "reconcile อู่ที่ไม่มีอยู่ → error" "select * from $S.reconcile_garage_json('{}'::jsonb, gen_random_uuid())" "ไม่พบอู่"
tamper() { # <ชื่อทดสอบ> <ชื่อ check ที่ต้องแดง> <sql>
  local out; out="$(rec "$A_DOC" "$GA" "$SIDE" "$3" | tr '\n' ';')"
  if grep -qF -- "$2" <<<"$out"; then ok "$1 → จับได้ ($2)"; else bad "$1" "ไม่ถูกจับ ผลคือ: ${out:-ผ่านหมด}"; fi
}
tamper "ลูกค้าเบอร์โทรเพี้ยน" "ลูกค้า — checksum" "update $S.customers set phone='999' where garage_id='$GA' and legacy_id='c1';"
tamper "ลูกค้าหายหนึ่งราย" "ลูกค้า — จำนวน" "update $S.jobs set customer_id=null where garage_id='$GA' and customer_id=(select customer_id from $S.customers where garage_id='$GA' and legacy_id='c2'); delete from $S.customers where garage_id='$GA' and legacy_id='c2';"
tamper "ใบงานหาย" "ใบงาน (ฟิลด์หลัก) — จำนวน" "delete from $S.jobs where garage_id='$GA' and legacy_id='j2';"
tamper "ยอดค่าอะไหล่เพี้ยน" "ใบงาน (ฟิลด์หลัก) — checksum" "update $S.jobs set cost_parts=cost_parts+1 where garage_id='$GA' and legacy_id='j1';"
tamper "ยอดชำระรวมเพี้ยน" "ยอดเงินรวม (ใบงาน + งวดผ่อน + ค่าใช้จ่าย + เคลม) — checksum" "update $S.jobs set paid_amount=paid_amount+5 where garage_id='$GA' and legacy_id='j1';"
tamper "สถานะใบงานเพี้ยน" "ใบงาน (ฟิลด์หลัก) — checksum" "update $S.jobs set status='cancelled' where garage_id='$GA' and legacy_id='j1';"
tamper "ใบงานชี้ลูกค้าผิดคน" "ใบงาน: ผูกลูกค้า/รถ — checksum" "update $S.jobs set customer_id=(select customer_id from $S.customers where garage_id='$GA' and legacy_id='c2') where garage_id='$GA' and legacy_id='j1';"
tamper "ฟิลด์เสริม extra เพี้ยน" "ใบงาน (ใบรับรถ intake + ฟิลด์เสริม extra) — checksum" "update $S.jobs set extra='{}' where garage_id='$GA' and legacy_id='j1';"
tamper "งานในใบงานหาย" "งานในใบงาน (workLines) — จำนวน" "delete from $S.job_work_lines where garage_id='$GA';"
tamper "เคลมหาย" "เคลมประกัน — จำนวน" "delete from $S.claims where garage_id='$GA';"
tamper "รายการเคลมหนึ่งบรรทัดหาย" "รายการเคลม (claim lines) — จำนวน" "delete from $S.claim_lines where garage_id='$GA' and line_no=1;"
tamper "ความเสียหายหาย" "ความเสียหาย (damages) — จำนวน" "delete from $S.job_damages where garage_id='$GA';"
tamper "ค่าแรงเพี้ยน" "ค่าแรงตามแผนก (laborLines) — checksum" "update $S.job_labor_lines set amount=amount+1 where garage_id='$GA';"
tamper "อะไหล่ในใบงานหาย" "รายการอะไหล่ (partLines/cashLines) — จำนวน" "delete from $S.job_part_lines where garage_id='$GA';"
tamper "รายการ QC เพี้ยน" "รายการ QC — checksum" "update $S.job_qc_items set result='fail' where garage_id='$GA';"
tamper "งวดผ่อนเพี้ยน" "งวดผ่อน (installments) — checksum" "update $S.job_installments set amount=amount+1 where garage_id='$GA';"
tamper "ค่าใช้จ่ายหาย" "ค่าใช้จ่าย/เงินพิเศษ (charges, extras, oldDamages) — จำนวน" "delete from $S.job_money_notes where garage_id='$GA';"
tamper "รูปหาย" "รูปภาพ (ทุกอัลบั้ม) — จำนวน" "delete from $S.job_photos where garage_id='$GA' and album='intake';"
tamper "รูปชี้ไฟล์ผิด" "รูปภาพ (ทุกอัลบั้ม) — checksum" "update $S.job_photos set ref='media:zzzz' where garage_id='$GA' and album='intake' and position=1;"
tamper "เอกสารแนบหาย" "เอกสารแนบ (job docs) — จำนวน" "delete from $S.job_documents where garage_id='$GA';"
tamper "เอกสารพิมพ์หาย" "เอกสารพิมพ์ 4 แบบ (รับรถ/ใบ Job/ใบแจ้งหนี้/ใบเสนอราคา: ชุดคีย์ต่อใบงาน) — จำนวน" "delete from $S.job_print_docs where garage_id='$GA' and doc_type='quote';"
tamper "เลขที่ใบแจ้งหนี้หาย" "เลขที่เอกสาร ใบแจ้งหนี้/ใบเสนอราคา (เลขที่ไม่ซ้ำทั้งหมดต้องยังอยู่) — จำนวน" "update $S.job_print_docs set doc_no='' where garage_id='$GA' and doc_type='invoice' and doc_no<>'';"
tamper "สต็อกคงเหลือเพี้ยน" "สต็อก: รายการ (ชื่อ/หน่วย/คงเหลือ/ขั้นต่ำ/ต้นทุน/ที่เก็บ/SKU) — checksum" "update $S.stock_items set qty=qty+1 where garage_id='$GA' and legacy_id='s1';"
tamper "สต็อกหายหนึ่งรายการ" "สต็อก: รายการ (ชื่อ/หน่วย/คงเหลือ/ขั้นต่ำ/ต้นทุน/ที่เก็บ/SKU) — จำนวน" "delete from $S.stock_items where garage_id='$GA' and legacy_id='s2';"
tamper "การเคลื่อนไหวสต็อกหาย" "สต็อก: การเคลื่อนไหว (รับเข้า/ตัด/ปรับ + ผูกใบงาน) — จำนวน" "delete from $S.stock_moves where garage_id='$GA' and legacy_id='m1';"
tamper "การตัดสต็อกหลุดจากใบงาน" "สต็อก: การเคลื่อนไหว (รับเข้า/ตัด/ปรับ + ผูกใบงาน) — checksum" "update $S.stock_moves set job_id=null where garage_id='$GA' and legacy_id='m2';"
tamper "บัญชีดำหาย" "บัญชีดำ — จำนวน" "delete from $S.blacklist_entries where garage_id='$GA';"
tamper "พนักงานหาย" "พนักงาน + บทบาท — จำนวน" "delete from $S.staff where garage_id='$GA' and display_name='ช่างเอ';"
tamper "บทบาทพนักงานเพี้ยน" "พนักงาน + บทบาท — checksum" "update $S.staff set roles='{viewer}' where garage_id='$GA' and display_name='ช่างเอ';"
tamper "หัวเอกสารเพี้ยน" "ตั้งค่าอู่ (หัวเอกสาร + รายการ QC) — checksum" "update $S.garage_settings set doc_settings='{}' where garage_id='$GA';"
tamper "ตั้งค่าแจ้งเตือนเพี้ยน" "ตั้งค่าแจ้งเตือน — checksum" "update $S.notification_settings set alert_lead_days=9 where garage_id='$GA' and user_id is null;"
tamper "บริษัทประกันหาย" "บริษัทประกัน — จำนวน" "delete from $S.insurers where garage_id='$GA';"
tamper "ยี่ห้อรถเพี้ยน" "ยี่ห้อรถ — checksum" "update $S.car_brands set name=name||'x' where garage_id='$GA';"
tamper "อะไหล่มาตรฐานหาย" "รายการอะไหล่มาตรฐาน — จำนวน" "delete from $S.part_catalog where garage_id='$GA';"
tamper "ไฟล์ media หนึ่งรายการหาย" "ไฟล์รูป media (ref → path ใหม่ garages/<id>/media/) — จำนวน" "delete from $S.media where garage_id='$GA' and legacy_ref=(select min(legacy_ref) from $S.media where garage_id='$GA');"
tamper "path ของ media ชี้ผิดที่" "ไฟล์รูป media (ref → path ใหม่ garages/<id>/media/) — checksum" "update $S.media set storage_path=storage_path||'.bak' where garage_id='$GA';"
tamper "รูปหลุดจาก media (ไม่ผูก)" "รูป/เอกสารที่ยังไม่ผูกไฟล์ media ทั้งที่เป็น media: (ต้องเป็น 0)" "update $S.job_photos set media_id=null where garage_id='$GA' and ref like 'media:%';"
tamper "ประวัติแก้ไขหาย" "ไฟล์ข้างเคียง: ประวัติแก้ไขใบงาน — จำนวน" "delete from $S.job_history where garage_id='$GA';"
tamper "เครื่องที่ผูกชื่อหาย" "ไฟล์ข้างเคียง: เครื่องที่ผูกชื่อ (device seats) — จำนวน" "delete from $S.device_seats where garage_id='$GA';"
tamper "ชื่ออู่/เลขภาษีเพี้ยน" "อู่: ชื่อ/โทร/ที่อยู่/เลขภาษี/ownerKey/ป้ายสาขา — checksum" "update $S.garages set tax_id='1' where garage_id='$GA';"
tamper "มี payments โผล่ที่ import ไม่ได้สร้าง" "ตารางรับเงิน payments" "insert into $S.payments (garage_id, branch_id, amount) values ('$GA', '$HA', 1);"
expect_str "reconcile อู่ A ยังตรงหลังจำลองข้อมูลเพี้ยน (rollback แล้ว)" "$(rec "$A_DOC" "$GA" "$SIDE" | tr '\n' ';')" ""
unset ACCEPT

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
PADM=00000000-0000-4000-8000-0000000000aa; PADM2=00000000-0000-4000-8000-0000000000ab; CON=00000000-0000-4000-8000-0000000000a4; QCI=00000000-0000-4000-8000-0000000000a5; CRE=00000000-0000-4000-8000-0000000000a6; NEWOWN=00000000-0000-4000-8000-0000000000a7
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
  insert into $S.memberships (garage_id, user_id, role) select '$GA', user_id, 'accountant' from $S.app_users where email='acc@example.test';
  select $S.ensure_app_user('$CON', 'con@example.test'); select $S.ensure_app_user('$QCI', 'qci@example.test'); select $S.ensure_app_user('$CRE', 'cre@example.test');
  insert into $S.memberships (garage_id, user_id, role) select '$GA', user_id, 'contractor' from $S.app_users where email='con@example.test';
  insert into $S.memberships (garage_id, user_id, role) select '$GA', user_id, 'qc_inspector' from $S.app_users where email='qci@example.test';
  insert into $S.memberships (garage_id, user_id, role) select '$GA', user_id, 'creator' from $S.app_users where email='cre@example.test';
  select $S.ensure_app_user('$PADM', 'padmin@example.test'); select $S.grant_platform_admin('padmin@example.test', 'เจ้าของระบบ (ทดสอบ)');
  select $S.ensure_app_user('$PADM2', 'padmin2@example.test'); select $S.ensure_app_user('$NEWOWN', 'newowner@example.test');" >/dev/null 2>&1 \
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
echo "== 5b) สต็อก: ช่าง/ผู้รับเหมาห้ามแตะทั้งอ่านและเขียน ; owner/manager/advisor อ่านเขียน ; viewer/creator/บัญชี/QC อ่านอย่างเดียว"
STOCK_ITEMS="$(val "select count(*) from $S.stock_items where garage_id='$GA'")"; STOCK_MOVES="$(val "select count(*) from $S.stock_moves where garage_id='$GA'")"
expect_eq "(ฐานข้อมูลมีสต็อกจริงให้ลอง: รายการ>0 การเคลื่อนไหว>0)" "select ($STOCK_ITEMS > 0 and $STOCK_MOVES > 0)" "t"
expect_eq "เจ้าของอ่านสต็อกได้ครบ" "$(as_sql $OA $GA "select (select count(*) from $S.stock_items)||'/'||(select count(*) from $S.stock_moves)")" "$STOCK_ITEMS/$STOCK_MOVES"
expect_eq "เสมียน (advisor) อ่านสต็อกได้ครบ" "$(as_sql $ADV $GA "select (select count(*) from $S.stock_items)||'/'||(select count(*) from $S.stock_moves)")" "$STOCK_ITEMS/$STOCK_MOVES"
expect_eq "viewer อ่านสต็อกได้ (อ่านอย่างเดียว)" "$(as_sql $VIEW $GA "select (select count(*) from $S.stock_items)||'/'||(select count(*) from $S.stock_moves)")" "$STOCK_ITEMS/$STOCK_MOVES"
for who in ACC QCI CRE; do
  case $who in ACC) u=$ACC; n="บัญชี";; QCI) u=$QCI; n="ตรวจ QC";; CRE) u=$CRE; n="creator";; esac
  expect_eq "$n อ่านสต็อกได้ครบ (อ่านอย่างเดียว)" "$(as_sql $u $GA "select (select count(*) from $S.stock_items)||'/'||(select count(*) from $S.stock_moves)")" "$STOCK_ITEMS/$STOCK_MOVES"
done
for who in MECH CON ACC QCI CRE; do
  case $who in MECH) u=$MECH; n="ช่าง";; CON) u=$CON; n="ผู้รับเหมา";; ACC) u=$ACC; n="บัญชี";; QCI) u=$QCI; n="ตรวจ QC";; CRE) u=$CRE; n="creator";; esac
  if [ "$who" = MECH ] || [ "$who" = CON ]; then
  expect_eq "$n อ่านรายการสต็อกไม่ได้ (0 แถว)" "$(as_sql $u $GA "select count(*) from $S.stock_items")" "0"
  expect_eq "$n อ่านการเคลื่อนไหว/ตัดสต็อกไม่ได้ (0 แถว)" "$(as_sql $u $GA "select count(*) from $S.stock_moves")" "0"
  fi
  expect_fail "$n เพิ่มรายการสต็อกไม่ได้" "$(as_sql $u $GA "insert into $S.stock_items (garage_id, branch_id, name) values ('$GA', '$HA', 'แอบเพิ่ม')")" "row-level security"
  expect_fail "$n ตัดสต็อก/รับเข้าไม่ได้" "$(as_sql $u $GA "insert into $S.stock_moves (garage_id, branch_id, item_id, kind, qty) values ('$GA', '$HA', '$IA', 'out', 1)")" "row-level security"
  expect_eq "$n แก้สต็อกไม่ได้ (0 แถว)" "$(as_sql $u $GA "with u as (update $S.stock_items set qty=0 returning 1) select count(*) from u")" "0"
  expect_eq "$n ลบสต็อกไม่ได้ (0 แถว)" "$(as_sql $u $GA "with d as (delete from $S.stock_moves returning 1) select count(*) from d")" "0"
done
expect_eq "ช่างยังเห็นใบงานที่ตัวเองได้รับ (ค่า default อื่นไม่เปลี่ยน)" "$(as_sql $MECH $GA "select string_agg(legacy_id, ',') from $S.jobs")" "j1"
expect_eq "ช่างเห็นใบงานที่มีการตัดสต็อก แต่ไม่เห็นรายการตัดสต็อกของใบงานนั้น" "$(as_sql $MECH $GA "select (select count(*) from $S.jobs where legacy_id='j1')||'/'||(select count(*) from $S.stock_moves where job_id='$JA')")" "1/0"
expect_fail "viewer เพิ่มรายการสต็อกไม่ได้" "$(as_sql $VIEW $GA "insert into $S.stock_items (garage_id, branch_id, name) values ('$GA', '$HA', 'x')")" "row-level security"
expect_fail "viewer ตัดสต็อกไม่ได้" "$(as_sql $VIEW $GA "insert into $S.stock_moves (garage_id, branch_id, item_id, kind, qty) values ('$GA', '$HA', '$IA', 'out', 1)")" "row-level security"
expect_eq "viewer แก้/ลบสต็อกไม่ได้ (0 แถว)" "$(as_sql $VIEW $GA "with u as (update $S.stock_items set qty=0 returning 1), d as (delete from $S.stock_moves returning 1) select (select count(*) from u)||'/'||(select count(*) from d)")" "0/0"
expect_ok "เสมียนเพิ่มรายการสต็อกได้" "$(as_sql $ADV $GA "insert into $S.stock_items (garage_id, branch_id, name, sku) values ('$GA', '$HA', 'ของใหม่ (เสมียน)', 'NEW-1')")"
expect_ok "เสมียนตัดสต็อกผูกใบงานได้" "$(as_sql $ADV $GA "insert into $S.stock_moves (garage_id, branch_id, item_id, kind, qty, job_id) values ('$GA', '$HA', '$IA', 'out', 1, '$JA')")"
expect_ok "เจ้าของแก้สต็อกได้" "$(as_sql $OA $GA "update $S.stock_items set min_qty=3 where item_id='$IA'")"
expect_eq "ผู้จัดการสาขา 2 เห็นสต็อกเฉพาะสาขา 2" "$(as_sql $BR2 $GA "select count(*)||':'||count(*) filter (where branch_id='$A2') from $S.stock_items")" "1:1"
q -c "delete from $S.stock_moves where garage_id='$GA' and note=''  and kind='out' and qty=1 and job_id='$JA' and legacy_id is null; delete from $S.stock_items where garage_id='$GA' and sku='NEW-1';" >/dev/null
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
echo "== 5c) platform admin: เจ้าของระบบ/พีทเท่านั้นสร้างอู่ใหม่ได้"
expect_fail "เสมียน (ไม่ใช่ platform admin) สร้างอู่ไม่ได้" "$(as_sql $ADV - "select $S.create_garage('adv-garage', 'อู่ใหม่ของที่ปรึกษา')")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_fail "เจ้าของอู่เอง (owner ของ A) สร้างอู่ใหม่ไม่ได้" "$(as_sql $OA $GA "select $S.create_garage('oa-second', 'อู่ที่สองของเจ้าของ A')")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_fail "ผู้ใช้หลายอู่ที่เป็น owner ของ B ก็สร้างอู่ไม่ได้" "$(as_sql $MULTI $GB "select $S.create_garage('multi-new', 'x')")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_fail "สร้างอู่ด้วย insert ตรงไม่ได้ (แม้เป็น platform admin)" "$(as_sql $PADM - "insert into $S.garages (slug, name) values ('direct', 'x')")" "permission denied"
expect_fail "ต้องล็อกอินถึงสร้างอู่ได้" "$(as_sql $NOBODY - "select $S.create_garage('nobody-g', 'x')")" "ต้องล็อกอิน"
expect_eq "platform admin เห็นแถวตัวเองใน platform_admins" "$(as_sql $PADM - "select count(*) from $S.platform_admins")" "1"
expect_eq "ผู้ใช้ทั่วไปเห็น platform_admins 0 แถว (ไม่รู้ว่าใครเป็นแอดมิน)" "$(as_sql $ADV - "select count(*) from $S.platform_admins")" "0"
expect_eq "is_platform_admin: แอดมิน = t" "$(as_sql $PADM - "select $S.is_platform_admin()")" "t"
expect_eq "is_platform_admin: เสมียน = f" "$(as_sql $ADV - "select $S.is_platform_admin()")" "f"
expect_fail "ผู้ใช้ทั่วไปแต่งตั้งตัวเองเป็นแอดมินไม่ได้ (insert)" "$(as_sql $ADV - "insert into $S.platform_admins (user_id) select user_id from $S.app_users where email='adv@example.test'")" "permission denied"
expect_fail "แอดมินเองก็เพิ่มแอดมินผ่าน API ไม่ได้ (ต้องทำฝั่งเซิร์ฟเวอร์)" "$(as_sql $PADM - "insert into $S.platform_admins (user_id) select user_id from $S.app_users where email='adv@example.test'")" "permission denied"
NEWG="$(q -tAc "$(as_sql $PADM - "select $S.create_garage('admin-garage', 'อู่ของแอดมิน')")" 2>&1 | tail -1)"
[[ "$NEWG" =~ ^[0-9a-f-]{36}$ ]] && ok "create_garage: platform admin สร้างอู่ได้" || bad "create_garage (platform admin)" "$NEWG"
expect_eq "แอดมินที่สร้างให้ตัวเองเป็น owner ของอู่ใหม่ + มีสาขาหลัก" "$(as_sql $PADM $NEWG "select (select role from $S.memberships where garage_id='$NEWG')||'/'||(select count(*) from $S.branches)")" "owner/1"
NEWG2="$(q -tAc "$(as_sql $PADM - "select $S.create_garage('for-someone', 'อู่ที่สร้างให้เจ้าของใหม่', 'HQ', 'สำนักงานใหญ่', 'NewOwner@Example.test')")" 2>&1 | tail -1)"
[[ "$NEWG2" =~ ^[0-9a-f-]{36}$ ]] && ok "create_garage: แอดมินสร้างอู่ให้เจ้าของอื่นได้ (ระบุอีเมล)" || bad "create_garage ให้เจ้าของอื่น" "$NEWG2"
expect_eq "เจ้าของใหม่ได้ owner ของอู่นั้น (อีเมลตัวพิมพ์เล็ก)" "select u.email||':'||m.role from $S.memberships m join $S.app_users u using (user_id) where m.garage_id='$NEWG2'" "newowner@example.test:owner"
expect_eq "แอดมินที่สร้างให้คนอื่น ไม่ได้สิทธิ์ในอู่นั้น (เห็นข้อมูล 0)" "$(as_sql $PADM $NEWG2 "select (select count(*) from $S.branches)||'/'||(select count(*) from $S.garage_settings)||'/'||(select count(*) from $S.memberships where garage_id='$NEWG2')")" "0/0/0"
expect_eq "แอดมินไม่เห็นข้อมูลอู่ A (ไม่ใช่สมาชิก)" "$(as_sql $PADM $GA "select (select count(*) from $S.jobs)||'/'||(select count(*) from $S.customers)||'/'||(select count(*) from $S.stock_items)")" "0/0/0"
expect_eq "อู่ใหม่ไม่เห็นข้อมูลอู่ A" "$(as_sql $PADM $NEWG "select count(*) from $S.jobs")" "0"
expect_fail "slug ซ้ำสร้างไม่ได้" "$(as_sql $PADM - "select $S.create_garage('garage-a', 'ซ้ำ')")" "duplicate key"
expect_eq "แอดมินดูรายชื่ออู่ทั้งแพลตฟอร์มได้ (ชื่อ/สถานะ/เจ้าของ)" "$(as_sql $PADM - "select string_agg(slug, ',' order by slug) from $S.platform_list_garages()")" "admin-garage,for-someone,garage-a,garage-b"
expect_fail "ผู้ใช้ทั่วไปดูรายชื่ออู่ทั้งแพลตฟอร์มไม่ได้" "$(as_sql $ADV - "select * from $S.platform_list_garages()")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_ok "แอดมินระงับอู่ได้" "$(as_sql $PADM - "select $S.platform_set_garage_status('$NEWG2', 'suspended')")"
expect_eq "อู่ที่ถูกระงับ: เจ้าของใหม่เห็น 0" "$(as_sql $NEWOWN $NEWG2 "select count(*) from $S.branches")" "0"
expect_ok "แอดมินเปิดอู่กลับได้" "$(as_sql $PADM - "select $S.platform_set_garage_status('$NEWG2', 'active')")"
expect_fail "ผู้ใช้ทั่วไประงับอู่ไม่ได้" "$(as_sql $OA $GA "select $S.platform_set_garage_status('$GA', 'suspended')")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_ok "เจ้าของอู่ที่แอดมินสร้างให้เพิ่มสาขาของตัวเองได้" "$(as_sql $NEWOWN $NEWG2 "insert into $S.branches (garage_id, code, name) values ('$NEWG2', 'B2', 'สาขา 2')")"
expect_ok "เจ้าของอู่เพิ่มพนักงานในอู่ตัวเองได้" "$(as_sql $NEWOWN $NEWG2 "insert into $S.staff (garage_id, display_name, roles) values ('$NEWG2', 'ช่างใหม่', '{mechanic}')")"
CREU="$(val "select user_id from $S.app_users where email='cre@example.test'")"
expect_ok "เจ้าของอู่เพิ่มสิทธิ์สมาชิกในอู่ตัวเองได้ (รู้ user_id จากระบบเชิญ)" "$(as_sql $NEWOWN $NEWG2 "insert into $S.memberships (garage_id, user_id, role) values ('$NEWG2', '$CREU', 'advisor')")"
expect_eq "เจ้าของอู่ค้นรายชื่อผู้ใช้ของอู่อื่นไม่ได้ (เห็นแค่ตัวเองและคนในอู่)" "$(as_sql $NEWOWN $NEWG2 "select count(*) from $S.app_users where email in ('adv@example.test','mech@example.test')")" "0"
expect_eq "เจ้าของอู่ที่เพิ่มสิทธิ์ ไม่กระทบอู่อื่นของคนนั้น (cre ยังเป็น creator ของ A)" "select string_agg(garage_id::text||':'||role, ',' order by role) from $S.memberships m join $S.app_users u using (user_id) where u.email='cre@example.test'" "$NEWG2:advisor,$GA:creator"
expect_fail "เจ้าของอู่ไม่แต่งตั้ง platform admin ได้" "$(as_sql $NEWOWN $NEWG2 "update $S.app_users set display_name='x' where false; insert into $S.platform_admins (user_id) values ($S.current_user_id())")" "permission denied"
expect_fail "ถอน platform admin คนสุดท้ายไม่ได้" "select $S.revoke_platform_admin('padmin@example.test')" "อย่างน้อยหนึ่งคน"
q -c "select $S.grant_platform_admin('padmin2@example.test', 'พีท (ทดสอบ)')" >/dev/null
expect_ok "ถอน platform admin เมื่อยังมีคนอื่นได้" "select $S.revoke_platform_admin('padmin2@example.test')"

echo "== 5d) คอนโซลผู้ดูแลแพลตฟอร์ม (เว็บ Developer แยก): ผู้ดูแลเท่านั้น, คุมได้ทุกอู่, บันทึก audit"
for fn in "platform_garage_stats()" "platform_list_members('$GA')" "platform_read_history('$GA', now() - interval '10 years', now() + interval '1 day', 10)" "platform_export_garage('$GA')" "platform_read_audit(null, 10)" "platform_list_admins()" "platform_list_snapshots('$GA')"; do
  expect_fail "เจ้าของอู่ (ไม่ใช่ผู้ดูแล) เรียก $fn ไม่ได้ แม้เป็นอู่ตัวเอง" "$(as_sql $OA $GA "select * from $S.$fn")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
done
expect_fail "ผู้ไม่มีบัญชีเรียกคอนโซลไม่ได้" "$(as_sql $NOBODY - "select * from $S.platform_garage_stats()")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_fail "ไม่มี claims เลย เรียกคอนโซลไม่ได้" "set role authenticated; select * from $S.platform_garage_stats()" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_fail "เจ้าของอู่เพิ่มสมาชิกผ่านคอนโซลไม่ได้" "$(as_sql $OA $GA "select $S.platform_set_member('$GA', 'x@example.test', 'owner')")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_fail "เจ้าของอู่ลบอู่ผ่านคอนโซลไม่ได้" "$(as_sql $OA $GA "select $S.platform_delete_garage('$GA', 'garage-a')")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_fail "เจ้าของอู่สร้างอู่ผ่านคอนโซลไม่ได้" "$(as_sql $OA $GA "select $S.platform_create_garage('owner-made', 'x', 'owner-a@example.test')")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_fail "เสมียนเขียน audit เองไม่ได้ (platform_log)" "$(as_sql $ADV $GA "select $S.platform_log('x')")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_eq "authenticated เรียก _platform_log ตรงไม่ได้ ; anon เรียก platform_* ไม่ได้" "select has_function_privilege('authenticated', '$S._platform_log(text, uuid, jsonb)', 'execute') or has_function_privilege('anon', '$S.platform_garage_stats()', 'execute') or has_function_privilege('anon', '$S.platform_delete_garage(uuid, text)', 'execute')" "f"
expect_eq "authenticated เขียน platform_audit / platform_snapshots ตรงไม่ได้" "select has_table_privilege('authenticated', '$S.platform_audit', 'insert') or has_table_privilege('authenticated', '$S.platform_audit', 'update') or has_table_privilege('authenticated', '$S.platform_audit', 'delete') or has_table_privilege('authenticated', '$S.platform_snapshots', 'insert') or has_table_privilege('authenticated', '$S.platform_snapshots', 'delete')" "f"
NG="$(val "select count(*) from $S.garages")"
expect_eq "ผู้ดูแลเห็นทุกอู่ในสถิติ" "$(as_sql $PADM - "select count(*) from $S.platform_garage_stats()")" "$NG"
expect_eq "สถิติจำนวนใบงาน/ลูกค้าของอู่ A ตรงกับตาราง" "$(as_sql $PADM - "select jobs||':'||customers from $S.platform_garage_stats() where garage_id='$GA'")" "$(val "select (select count(*) from $S.jobs where garage_id='$GA')||':'||(select count(*) from $S.customers where garage_id='$GA')")"
expect_eq "อู่ A มาจาก import → from_legacy = t" "$(as_sql $PADM - "select from_legacy from $S.platform_garage_stats() where garage_id='$GA'")" "t"
CG="$(q -tA -c "$(as_sql $PADM - "select $S.platform_create_garage('Console-Test', 'อู่ทดสอบคอนโซล', 'Console-Owner@Example.test')")" 2>&1 | tail -1)"
[[ "$CG" =~ ^[0-9a-f-]{36}$ ]] && ok "ผู้ดูแลสร้างอู่ผ่านคอนโซลได้ (slug/อีเมลเป็นตัวเล็ก)" || bad "platform_create_garage" "$CG"
expect_eq "อู่ใหม่ slug ตัวเล็ก + เจ้าของตามอีเมล" "select g.slug||':'||u.email from $S.garages g join $S.app_users u on u.user_id=g.owner_user_id where g.garage_id='$CG'" "console-test:console-owner@example.test"
expect_eq "ผู้ดูแลไม่ได้สิทธิ์ในอู่ที่สร้างให้คนอื่น (ไม่ใช่สมาชิก)" "select count(*) from $S.memberships m join $S.app_users u using (user_id) where m.garage_id='$CG' and u.email='padmin@example.test'" "0"
expect_eq "ผู้ดูแลอ่านตารางข้อมูลอู่ตรง ๆ ไม่ได้ (RLS เดิมยังคุม)" "$(as_sql $PADM "$CG" "select count(*) from $S.branches")" "0"
expect_fail "อีเมลเจ้าของผิดรูปแบบ สร้างอู่ไม่ได้" "$(as_sql $PADM - "select $S.platform_create_garage('bad-owner', 'x', 'not-an-email')")" "อีเมลเจ้าของอู่ไม่ถูกต้อง"
expect_ok "ผู้ดูแลแก้ชื่อ/slug/โทร/ที่อยู่/เลขภาษีอู่ได้" "$(as_sql $PADM - "select $S.platform_update_garage('$CG', 'อู่ทดสอบคอนโซล 2', 'console-test-2', '000-000-0000', 'ที่อยู่สมมติ', '0000000000000')")"
expect_eq "ค่าใหม่ถูกบันทึก" "select name||'|'||slug||'|'||phone from $S.garages where garage_id='$CG'" "อู่ทดสอบคอนโซล 2|console-test-2|000-000-0000"
expect_fail "slug ผิดรูปแบบแก้ไม่ได้" "$(as_sql $PADM - "select $S.platform_update_garage('$CG', 'x', 'BAD SLUG!', '', '', '')")" "slug_check"
expect_fail "slug ซ้ำอู่อื่นไม่ได้" "$(as_sql $PADM - "select $S.platform_update_garage('$CG', 'x', 'garage-a', '', '', '')")" "garages_slug_key"
expect_ok "ผู้ดูแลเพิ่มช่างให้อู่ใดก็ได้" "$(as_sql $PADM - "select $S.platform_set_member('$CG', 'Console-Mech@example.test', 'mechanic')")"
expect_ok "ผู้ดูแลเปลี่ยนบทบาทเป็นผู้จัดการ" "$(as_sql $PADM - "select $S.platform_set_member('$CG', 'console-mech@example.test', 'manager')")"
expect_eq "หนึ่งบัญชีหนึ่งบทบาทต่ออู่ (เปลี่ยน ไม่เพิ่มแถว)" "$(as_sql $PADM - "select string_agg(email||'='||role, ',' order by email) from $S.platform_list_members('$CG')")" "console-mech@example.test=manager,console-owner@example.test=owner"
expect_ok "ผู้ดูแลตั้งเจ้าของเพิ่มได้ (เจ้าของอู่ทำเองไม่ได้)" "$(as_sql $PADM - "select $S.platform_set_member('$CG', 'console-mech@example.test', 'owner')")"
expect_ok "เปลี่ยนกลับเป็นผู้จัดการได้ (ยังมีเจ้าของอีกคน)" "$(as_sql $PADM - "select $S.platform_set_member('$CG', 'console-mech@example.test', 'manager')")"
expect_fail "ปิดเจ้าของคนสุดท้ายไม่ได้" "$(as_sql $PADM - "select $S.platform_set_member('$CG', 'console-owner@example.test', 'owner', null, false)")" "อย่างน้อยหนึ่งคน"
expect_fail "ลบเจ้าของคนสุดท้ายไม่ได้" "$(as_sql $PADM - "select $S.platform_remove_member('$CG', 'console-owner@example.test')")" "อย่างน้อยหนึ่งคน"
expect_fail "บทบาทผิดไม่ได้" "$(as_sql $PADM - "select $S.platform_set_member('$CG', 'z@example.test', 'boss')")" "บทบาทไม่ถูกต้อง"
expect_fail "สาขาของอู่อื่นใช้ไม่ได้ (ข้ามอู่)" "$(as_sql $PADM - "select $S.platform_set_member('$CG', 'z@example.test', 'advisor', '$A2')")" "ไม่พบสาขา"
expect_eq "ลบสมาชิกได้" "$(as_sql $PADM - "select $S.platform_remove_member('$CG', 'console-mech@example.test')")" "1"
expect_fail "ลบซ้ำ = ไม่ได้เป็นสมาชิก" "$(as_sql $PADM - "select $S.platform_remove_member('$CG', 'console-mech@example.test')")" "ไม่ได้เป็นสมาชิก"
expect_fail "รีเซ็ตการผูกบัญชีผู้ดูแลไม่ได้" "$(as_sql $PADM - "select $S.platform_reset_user_link('padmin@example.test')")" "ผู้ดูแลแพลตฟอร์ม"
expect_ok "รีเซ็ตการผูกบัญชีพนักงานได้" "$(as_sql $PADM - "select $S.platform_reset_user_link('acc@example.test')")"
expect_eq "auth_user_id ถูกล้าง" "select count(*) from $S.app_users where email='acc@example.test' and auth_user_id is null" "1"
q -c "select $S.ensure_app_user('$ACC', 'acc@example.test')" >/dev/null
expect_eq "ล็อกอินครั้งถัดไปผูกกลับตามอีเมล" "select auth_user_id from $S.app_users where email='acc@example.test'" "$ACC"
expect_fail "สถานะผิดไม่ได้" "$(as_sql $PADM - "select $S.platform_set_garage_status('$CG', 'deleted')")" "สถานะไม่ถูกต้อง"
expect_fail "ลบอู่ที่ยังเปิดอยู่ไม่ได้ (ต้องระงับก่อน)" "$(as_sql $PADM - "select $S.platform_delete_garage('$CG', 'console-test-2')")" "ต้องระงับ"
q -c "update $S.app_users set auth_user_id='00000000-0000-4000-8000-0000000000c7' where email='console-owner@example.test'" >/dev/null
expect_eq "ก่อนระงับ เจ้าของอู่ใหม่เข้าได้" "$(as_sql 00000000-0000-4000-8000-0000000000c7 "$CG" "select $S.has_access('$CG', null, '{owner}')")" "t"
expect_ok "ระงับอู่ได้" "$(as_sql $PADM - "select $S.platform_set_garage_status('$CG', 'suspended')")"
COWN=00000000-0000-4000-8000-0000000000c7
q -c "update $S.app_users set auth_user_id='$COWN' where email='console-owner@example.test'" >/dev/null
expect_eq "อู่ที่ถูกระงับ เจ้าของเข้าไม่ได้ (has_access = f)" "$(as_sql $COWN "$CG" "select $S.has_access('$CG', null, '{owner}')")" "f"
expect_ok "เปิดอู่กลับได้" "$(as_sql $PADM - "select $S.platform_set_garage_status('$CG', 'active')")"
echo "== 5d-2) จำนวนรูปสูงสุดต่อใบงาน (รายอู่): ค่าเริ่มต้น 20/40, เฉพาะเจ้าของอู่แก้, คอนโซลดู/แก้ได้, อู่อื่นไม่ถูกกระทบ"
expect_eq "ค่าเริ่มต้น 20/40 และเจ้าของแก้ได้" "$(as_sql $OA $GA "select (l->>'doc')||'/'||(l->>'damage')||'/'||(l->>'canEdit') from $S.app_photo_limits() l")" "20/40/true"
expect_eq "ผู้ช่วย (ไม่ใช่เจ้าของ) อ่านได้ แต่แก้ไม่ได้ (canEdit=false)" "$(as_sql $ADV $GA "select (l->>'doc')||'/'||(l->>'damage')||'/'||(l->>'canEdit') from $S.app_photo_limits() l")" "20/40/false"
expect_fail "ที่ปรึกษา (ไม่ใช่เจ้าของ) ตั้งจำนวนรูปไม่ได้" "$(as_sql $ADV $GA "select $S.app_set_photo_limits(30, 60)")" "เฉพาะเจ้าของอู่"
expect_fail "คนนอกอู่ตั้งจำนวนรูปของอู่ไม่ได้" "$(as_sql $NOBODY $GA "select $S.app_set_photo_limits(30, 60)")" "เฉพาะเจ้าของอู่"
expect_fail "เจ้าของอู่ B ตั้งค่าของอู่ A ไม่ได้ (ข้ามอู่)" "$(as_sql $OB $GA "select $S.app_set_photo_limits(30, 60)")" "เฉพาะเจ้าของอู่"
expect_fail "ไม่ได้เลือกอู่ → ตั้งไม่ได้" "$(as_sql $OA - "select $S.app_set_photo_limits(30, 60)")" "ยังไม่ได้เลือกอู่"
expect_fail "จำนวนรูป 0 ไม่ได้" "$(as_sql $OA $GA "select $S.app_set_photo_limits(0, 60)")" "1–500"
expect_fail "จำนวนรูป 501 ไม่ได้" "$(as_sql $OA $GA "select $S.app_set_photo_limits(30, 501)")" "1–500"
expect_eq "ยังเป็น 20/40 หลังตั้งไม่สำเร็จ" "select photo_limit_doc||'/'||photo_limit_damage from $S.garages where garage_id='$GA'" "20/40"
expect_ok "เจ้าของอู่เปลี่ยนเป็น 25/60 ได้" "$(as_sql $OA $GA "select $S.app_set_photo_limits(25, 60)")"
expect_eq "อ่านกลับได้ 25/60 (ทุกบทบาทเห็นค่าเดียวกัน)" "$(as_sql $ADV $GA "select (l->>'doc')||'/'||(l->>'damage') from $S.app_photo_limits() l")" "25/60"
expect_eq "อู่ B ไม่ถูกกระทบ (ยัง 20/40)" "$(as_sql $OB $GB "select (l->>'doc')||'/'||(l->>'damage') from $S.app_photo_limits() l")" "20/40"
expect_fail "เจ้าของอู่เรียกฟังก์ชันคอนโซลดูจำนวนรูปไม่ได้" "$(as_sql $OA $GA "select $S.platform_photo_limits('$GA')")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_fail "เจ้าของอู่ตั้งจำนวนรูปผ่านคอนโซลไม่ได้" "$(as_sql $OA $GA "select $S.platform_set_photo_limits('$GA', 99, 99)")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_eq "คอนโซลเห็นค่าของอู่ A = 25/60" "$(as_sql $PADM - "select (l->>'doc')||'/'||(l->>'damage') from $S.platform_photo_limits('$GA') l")" "25/60"
expect_ok "คอนโซลตั้งอู่ A เป็น 30/50 ได้" "$(as_sql $PADM - "select $S.platform_set_photo_limits('$GA', 30, 50)")"
expect_eq "เจ้าของอู่ A เห็นค่าที่คอนโซลตั้ง" "$(as_sql $OA $GA "select (l->>'doc')||'/'||(l->>'damage') from $S.app_photo_limits() l")" "30/50"
expect_fail "คอนโซลตั้งค่านอกช่วงไม่ได้" "$(as_sql $PADM - "select $S.platform_set_photo_limits('$GA', 30, 1000)")" "1–500"
expect_fail "คอนโซลตั้งอู่ที่ไม่มีไม่ได้" "$(as_sql $PADM - "select $S.platform_set_photo_limits(gen_random_uuid(), 30, 50)")" "ไม่พบอู่"
expect_eq "audit บันทึกการตั้งจำนวนรูปผ่านคอนโซล" "select count(*) from $S.platform_audit where action='garage.photo_limits' and garage_id='$GA'" "1"
expect_ok "คืนค่า 20/40" "$(as_sql $OA $GA "select $S.app_set_photo_limits(20, 40)")"
SN1="$(q -tA -c "$(as_sql $PADM - "select $S.platform_snapshot_garage('$CG', 'ก่อนทดสอบ')")" | tail -1)"
q -c "$(as_sql $PADM - "select $S.platform_snapshot_garage('$CG', '')")" >/dev/null
expect_eq "ชุดสำรองตั้งชื่อเรียงเวอร์ชัน" "$(as_sql $PADM - "select string_agg(name, ',' order by name) from $S.platform_list_snapshots('$CG')")" "ERP 1.01,ERP 1.02"
expect_fail "เจ้าของอู่ดาวน์โหลดชุดสำรองผ่านคอนโซลไม่ได้" "$(as_sql $OA $GA "select $S.platform_get_snapshot('$CG', '$SN1')")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_eq "ผู้ดูแลดาวน์โหลดชุดสำรองได้ (มี shop)" "$(as_sql $PADM - "select ($S.platform_get_snapshot('$CG', '$SN1') -> 'shop' ->> 'name') is not null")" "t"
expect_fail "กู้คืนต้องพิมพ์ slug ยืนยันให้ตรง" "$(as_sql $PADM - "select $S.platform_restore_snapshot('$CG', '$SN1', 'wrong')")" "ยืนยันไม่ตรง"
expect_fail "เจ้าของอู่ขอรายการรูปของชุดสำรองผ่านคอนโซลไม่ได้" "$(as_sql $OA $GA "select $S.platform_snapshot_media_refs('$CG', '$SN1')")" "เฉพาะผู้ดูแลแพลตฟอร์ม"
expect_eq "ชุดสำรองที่ไม่มีรูปอ้างอิง → รายการว่าง" "$(as_sql $PADM - "select coalesce(array_length($S.platform_snapshot_media_refs('$CG', '$SN1'), 0), 0)")" "0"
q -c "update $S.platform_snapshots set doc = jsonb_set(doc, '{jobs}', '[{\"album\":[\"media:aaaa1111\",\"media:aaaa1111\",\"media:bbbb2222\"],\"damages\":[{\"photos\":[\"media:cccc3333\",\"data:x\"]}]}]'::jsonb) where snapshot_id='$SN1'" >/dev/null
expect_eq "รายการรูปของชุดสำรอง: ไม่ซ้ำ เรียงลำดับ ไม่รวมที่ไม่ใช่ media:" "$(as_sql $PADM - "select array_to_string($S.platform_snapshot_media_refs('$CG', '$SN1'), ',')")" "aaaa1111,bbbb2222,cccc3333"
expect_fail "ขอรายการรูปของชุดสำรองที่ไม่ใช่ของอู่นี้ไม่ได้" "$(as_sql $PADM - "select $S.platform_snapshot_media_refs('$GA', '$SN1')")" "ไม่พบชุดสำรอง"
expect_eq "ส่งออกอู่ A โดยผู้ดูแล: ใบงานครบ" "$(as_sql $PADM - "select jsonb_array_length($S.platform_export_garage('$GA') -> 'jobs')")" "$(val "select count(*) from $S.jobs where garage_id='$GA'")"
expect_eq "ผู้ดูแลอ่านประวัติการแก้ไขของอู่ใดก็ได้ (JSON array)" "$(as_sql $PADM - "select jsonb_typeof($S.platform_read_history('$GA', now() - interval '10 years', now() + interval '1 day', 10))")" "array"
expect_fail "ลบอู่ที่ย้ายมาจากระบบจริงไม่ได้ (แม้ระงับแล้ว)" "$(as_sql $PADM - "select $S.platform_set_garage_status('$GA', 'suspended'); select $S.platform_delete_garage('$GA', 'garage-a')")" "ระบบจริง"
q -c "$(as_sql $PADM - "select $S.platform_set_garage_status('$GA', 'active')")" >/dev/null
expect_fail "เสมียนตั้งโหมดกู้คืนเองแล้วบันทึกทั้งอู่ ก็ยังไม่ได้สิทธิ์ (ต้องเป็นผู้ดูแล)" "$(as_sql $VIEW $GA "select set_config('$S.platform_restore', '$GA', false); select $S.app_save_garage($S.app_export_garage('$GA'))")" "ไม่มีสิทธิ์บันทึก"
expect_ok "ระงับแล้วลบอู่ทดสอบได้ (พิมพ์ slug)" "$(as_sql $PADM - "select $S.platform_set_garage_status('$CG', 'closed'); select $S.platform_delete_garage('$CG', 'console-test-2')")"
expect_eq "อู่ถูกลบพร้อมข้อมูลทั้งหมด (สาขา/สมาชิก/ชุดสำรอง)" "select (select count(*) from $S.garages where garage_id='$CG')+(select count(*) from $S.branches where garage_id='$CG')+(select count(*) from $S.memberships where garage_id='$CG')+(select count(*) from $S.platform_snapshots where garage_id='$CG')" "0"
expect_eq "audit ครบทุกการกระทำ และยังอยู่หลังลบอู่" "$(as_sql $PADM - "select string_agg(distinct a ->> 'action', ',' order by a ->> 'action') from jsonb_array_elements($S.platform_read_audit('$CG', 100)) a")" "garage.create,garage.delete,garage.status,garage.update,member.remove,member.set,snapshot.create,snapshot.download"
expect_eq "audit บันทึกอีเมลผู้ทำ" "$(as_sql $PADM - "select count(*) from $S.platform_audit where garage_id='$CG' and actor_email <> 'padmin@example.test'")" "0"
expect_eq "ผู้ใช้ทั่วไปเห็น platform_audit 0 แถว" "$(as_sql $ADV $GA "select count(*) from $S.platform_audit")" "0"
expect_fail "ผู้ดูแลเองก็แก้ audit ไม่ได้" "$(as_sql $PADM - "delete from $S.platform_audit")" "permission denied"
expect_eq "รายชื่อผู้ดูแลแพลตฟอร์ม" "$(as_sql $PADM - "select string_agg(email, ',') from $S.platform_list_admins()")" "padmin@example.test"
q -c "update $S.app_users set disabled_at=now() where email='padmin@example.test'" >/dev/null
expect_fail "แอดมินที่ถูกปิดบัญชีสร้างอู่ไม่ได้" "$(as_sql $PADM - "select $S.create_garage('disabled-admin-g', 'x')")" "ต้องล็อกอิน"
q -c "update $S.app_users set disabled_at=null where email='padmin@example.test'" >/dev/null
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
expect_eq "rollback ที่หยุดไม่ลบอะไร" "select count(*) from $S.garages" "4"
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

echo "== 9) ซ้อมการย้ายด้วยข้อมูลรูปร่างเหมือนระบบจริง (สังเคราะห์ ~80 ใบงาน): dry-run → import ตรวจครบ → คัดลอกรูป → verify"
SHP="$tmp/shaped"; SKEY="email:shaped-owner@example.test"; MIGRATE="$root/scripts/mt-migrate.mjs"
node "$root/scripts/gen-shaped-fixture.mjs" --out "$SHP" --owner-key "$SKEY" --jobs 80 >"$tmp/shaped.info" 2>&1 && ok "สร้างข้อมูลสังเคราะห์รูปร่างระบบจริง" || bad "gen-shaped-fixture" "$(cat "$tmp/shaped.info")"
LEGACY_KEY="$(sed -n 's/.*"legacyKey":"\([^"]*\)".*/\1/p' "$tmp/shaped.info")"
node "$MIGRATE" export --root "$SHP" --owner-key "$SKEY" --out-doc "$tmp/sh-doc.json" --out-side "$tmp/sh-side.json" >"$tmp/sh-export.info" 2>&1 && ok "export garage.json + ประวัติ + เครื่อง จากโฟลเดอร์สำเนา" || bad "export" "$(cat "$tmp/sh-export.info")"
G0="$(val "select count(*) from $S.garages")"
node "$MIGRATE" sql --root "$SHP" --owner-key "$SKEY" --slug shaped --owner-email Shaped-Owner@Example.test --mode dry-run >"$tmp/sh-dry.sql" 2>&1 || bad "สร้าง SQL dry-run" "$(cat "$tmp/sh-dry.sql")"
out="$(q -f "$tmp/sh-dry.sql" 2>&1)"
if grep -q "DRY RUN" <<<"$out" && ! grep -q "FAIL" <<<"$out" && grep -q "ไม่ตรง 0 ข้อ" <<<"$out"; then ok "dry-run: ตรวจทุกข้อผ่าน ($(grep -c 'OK  ' <<<"$out") ข้อ) และไม่มีข้อ FAIL"; else bad "dry-run" "$(grep -E 'FAIL|ERROR|ไม่ตรง' <<<"$out" | head -5)"; fi
expect_eq "dry-run ไม่ทิ้งข้อมูลใด (จำนวนอู่เท่าเดิม, ไม่มี app_user ใหม่)" "select (select count(*) from $S.garages)||'/'||(select count(*) from $S.app_users where email='shaped-owner@example.test')" "$G0/0"
node "$MIGRATE" sql --root "$SHP" --owner-key "$SKEY" --slug shaped --owner-email Shaped-Owner@Example.test --mode import >"$tmp/sh-import.sql" 2>&1 || bad "สร้าง SQL import" "$(cat "$tmp/sh-import.sql")"
out="$(q -f "$tmp/sh-import.sql" 2>&1)"
SG="$(sed -n 's/.*garage_id=\([0-9a-f-]\{36\}\).*/\1/p' <<<"$out" | head -1)"
if [[ "$SG" =~ ^[0-9a-f-]{36}$ ]] && ! grep -q "FAIL\|ERROR" <<<"$out"; then ok "import โหมดตรวจ: commit เมื่อตรงทุกข้อ"; else bad "import โหมดตรวจ" "$(grep -E 'FAIL|ERROR' <<<"$out" | head -5)"; fi
expect_eq "ข้อมูลเข้าครบ: ใบงาน/ลูกค้า/สต็อก/การเคลื่อนไหว/เคลม" "select (select count(*) from $S.jobs where garage_id='$SG')||'/'||(select count(*) from $S.customers where garage_id='$SG')||'/'||(select count(*) from $S.stock_items where garage_id='$SG')||'/'||(select count(*) from $S.stock_moves where garage_id='$SG')||'/'||(select count(*) > 0 from $S.claims where garage_id='$SG')" "80/60/40/$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).shop.stockMoves.length)' "$tmp/sh-doc.json")/true"
expect_eq "เลขใบงานซ้ำ 1 ใบติดธง และยังย้ายมาครบ" "select count(*) from $S.jobs where garage_id='$SG' and duplicate_flag" "1"
expect_str "reconcile หลัง import (เข้มงวด ไม่ยอมรับการข้าม): ตรงทุกข้อ" "$(ACCEPT=false recf "$tmp/sh-doc.json" "$SG" "$tmp/sh-side.json" | tr '\n' ';')" ""
shtamper() { local out; out="$(ACCEPT=false recf "$tmp/sh-doc.json" "$SG" "$tmp/sh-side.json" "$3" | tr '\n' ';')"; if grep -qF -- "$2" <<<"$out"; then ok "ข้อมูลจริงรูปร่างเดียวกัน: $1 → จับได้"; else bad "$1" "ไม่ถูกจับ: ${out:-ผ่านหมด}"; fi; }
shtamper "รายการเคลมหายหนึ่งบรรทัด" "รายการเคลม (claim lines) — จำนวน" "delete from $S.claim_lines where garage_id='$SG' and ctid=(select ctid from $S.claim_lines where garage_id='$SG' limit 1);"
shtamper "ยอดจ่ายใบงานเพี้ยน 1 บาท" "ยอดเงินรวม (ใบงาน + งวดผ่อน + ค่าใช้จ่าย + เคลม) — checksum" "update $S.jobs set paid_amount=paid_amount+1 where ctid=(select ctid from $S.jobs where garage_id='$SG' and paid_amount>0 limit 1);"
shtamper "การตัดสต็อกหนึ่งรายการหาย" "สต็อก: การเคลื่อนไหว (รับเข้า/ตัด/ปรับ + ผูกใบงาน) — จำนวน" "delete from $S.stock_moves where garage_id='$SG' and ctid=(select ctid from $S.stock_moves where garage_id='$SG' and kind='out' limit 1);"
shtamper "ข้อมูล EMCS ของเคลมเพี้ยน" "เคลมประกัน — checksum" "update $S.claims set emcs='{}' where ctid=(select ctid from $S.claims where garage_id='$SG' and emcs <> '{}'::jsonb limit 1);"
shtamper "รูปหนึ่งรูปหาย" "รูปภาพ (ทุกอัลบั้ม) — จำนวน" "delete from $S.job_photos where garage_id='$SG' and ctid=(select ctid from $S.job_photos where garage_id='$SG' limit 1);"
shtamper "ใบแจ้งหนี้หายหนึ่งใบ" "เอกสารพิมพ์ 4 แบบ (รับรถ/ใบ Job/ใบแจ้งหนี้/ใบเสนอราคา: ชุดคีย์ต่อใบงาน) — จำนวน" "delete from $S.job_print_docs where garage_id='$SG' and ctid=(select ctid from $S.job_print_docs where garage_id='$SG' and doc_type='invoice' limit 1);"
shtamper "ผู้รับผิดชอบ/บทบาทพนักงานหาย" "พนักงาน + บทบาท — จำนวน" "delete from $S.job_assignments where garage_id='$SG'; delete from $S.staff where garage_id='$SG' and display_name='ช่างตัวอย่าง 1';"
# ── รูป: คัดลอกจริงบนสำเนาโฟลเดอร์ ──
q -tA -c "select coalesce(json_agg(json_build_object('legacy_ref', legacy_ref, 'storage_path', storage_path)), '[]'::json) from $S.media where garage_id='$SG'" > "$tmp/sh-rows.json"
NROWS="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).length)' "$tmp/sh-rows.json")"
tree_sum() { (cd "$SHP" && find shops -type f | sort | xargs sha256sum | sha256sum | cut -c1-16); }
SUM0="$(tree_sum)"
MARGS=(--root "$SHP" --owner-key "$SKEY" --garage-id "$SG" --legacy-key "$LEGACY_KEY")
node "$MIGRATE" media "${MARGS[@]}" >"$tmp/sh-media-dry.json" 2>&1 && ok "คัดลอกรูป dry-run สำเร็จ" || bad "media dry-run" "$(cat "$tmp/sh-media-dry.json")"
expect_str "dry-run: แผนคัดลอกเท่าจำนวนแถว media ($NROWS) และยังไม่เขียนอะไร" "$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(r.plan.toCopy+"/"+r.report.copied+"/"+r.report.dryRun)' "$tmp/sh-media-dry.json")" "$NROWS/0/true"
[ ! -d "$SHP/garages" ] && ok "dry-run ไม่สร้างโฟลเดอร์ปลายทาง" || bad "dry-run" "มีโฟลเดอร์ garages/"
node "$MIGRATE" media-verify "${MARGS[@]}" --rows "$tmp/sh-rows.json" >"$tmp/sh-verify0.json" 2>&1 && bad "verify ก่อนคัดลอกต้องไม่ผ่าน" "ผ่าน" || ok "verify ก่อนคัดลอก: ไม่ผ่าน (ถูกต้อง)"
node "$MIGRATE" media "${MARGS[@]}" --execute yes >"$tmp/sh-media-run.json" 2>&1 && ok "คัดลอกรูปจริง (บนสำเนา) สำเร็จ" || bad "media execute" "$(cat "$tmp/sh-media-run.json")"
expect_str "คัดลอกและอ่านกลับตรงครบ $NROWS ไฟล์" "$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(r.report.copied+"/"+r.report.verified+"/"+r.report.ok)' "$tmp/sh-media-run.json")" "$NROWS/$NROWS/true"
expect_str "ต้นทาง shops/ ไม่ถูกแตะแม้ไบต์เดียว (checksum ทั้งโฟลเดอร์เท่าเดิม)" "$(tree_sum)" "$SUM0"
expect_str "จำนวนไฟล์ปลายทาง = จำนวนแถว media" "$(find "$SHP/garages/$SG/media" -type f | wc -l | tr -d ' ')" "$NROWS"
node "$MIGRATE" media-verify "${MARGS[@]}" --rows "$tmp/sh-rows.json" >"$tmp/sh-verify1.json" 2>&1 && ok "verify หลังคัดลอก: ผ่านทุกไฟล์ (path ในตาราง = path ที่คำนวณ = ไฟล์จริง)" || bad "verify หลังคัดลอก" "$(head -c 600 "$tmp/sh-verify1.json")"
node "$MIGRATE" media "${MARGS[@]}" --execute yes >"$tmp/sh-media-run2.json" 2>&1
expect_str "คัดลอกซ้ำ: ไม่คัดลอกอีก (idempotent)" "$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(r.report.copied+"/"+r.report.skippedSame)' "$tmp/sh-media-run2.json")" "0/$NROWS"
# ไฟล์ต้นทางหายหนึ่งไฟล์ → ต้องรายงานและ exit ไม่ใช่ 0
FIRST_SRC="$(find "$SHP/shops/email_shaped-owner_example.test/media" -type f | sort | head -1)"; mv "$FIRST_SRC" "$FIRST_SRC.hidden"
node "$MIGRATE" media "${MARGS[@]}" >"$tmp/sh-media-miss.json" 2>&1 && bad "ไฟล์ต้นทางหายต้องไม่ผ่าน" "ผ่าน" || ok "ไฟล์ต้นทางหาย: รายงานและไม่ผ่าน"
mv "$FIRST_SRC.hidden" "$FIRST_SRC"
# ── ข้อมูลที่ import ข้าม ต้องทำให้ import โหมดตรวจล้มทั้งธุรกรรม (ไม่ commit) ──
node -e '
const fs=require("fs"); const d=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
d.ownerKey="email:dup-owner@example.test"; d.jobs.push({...d.jobs[0]}); fs.writeFileSync(process.argv[2], JSON.stringify(d));' "$tmp/sh-doc.json" "$tmp/dup-doc.json"
node "$root/scripts/mt-migrate-sql.mjs" --doc "$tmp/dup-doc.json" --slug shaped-dup --mode import >"$tmp/dup-import.sql"
out="$(q -f "$tmp/dup-import.sql" 2>&1)"
if grep -q "reconcile ไม่ผ่าน" <<<"$out"; then ok "ใบงาน id ซ้ำที่ถูกข้าม: import โหมดตรวจล้มทั้งหมด"; else bad "import ใบงาน id ซ้ำ" "$(head -c 400 <<<"$out")"; fi
expect_eq "ล้มแล้วไม่มีอะไรค้าง (ไม่มีอู่ shaped-dup)" "select count(*) from $S.garages where slug='shaped-dup'" "0"
node "$root/scripts/mt-migrate-sql.mjs" --doc "$tmp/dup-doc.json" --slug shaped-dup --mode import --accept-skips yes >"$tmp/dup-import2.sql"
file_ok "ยอมรับการข้ามอย่างชัดเจน (--accept-skips yes) จึงผ่าน" "$tmp/dup-import2.sql"
expect_eq "…และอู่นั้นมีใบงาน 80 (ใบซ้ำถูกข้าม)" "select count(*) from $S.jobs j join $S.garages g using (garage_id) where g.slug='shaped-dup'" "80"
# ── 10) แอปใช้ฐานข้อมูลโดยตรง: app_export_garage / app_save_garage ──
echo "== 10) แอปอ่าน/บันทึกทั้งอู่ผ่านฐานข้อมูล (export ↔ save ไปกลับไม่เพี้ยน)"
SOWN="$(val "select gen_random_uuid()")"
q -c "update $S.app_users set auth_user_id='$SOWN' where email='shaped-owner@example.test'" >/dev/null
# asf <sub> <garage> <sql-with-:'d'> <doc-file> — รันในฐานะผู้ใช้ พร้อมตัวแปร d = เนื้อหาไฟล์
asf() { q -tA <<<"\\set d \`cat $4\`
$(as_sql "$1" "$2" "$3")" 2>&1; }
q -tA -c "select $S.app_export_garage('$SG')" > "$tmp/exp0.json"
expect_str "export (ฝั่งระบบ) อ่านกลับเป็น JSON ได้ มีใบงาน 80" "$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).jobs.length)' "$tmp/exp0.json")" "80"
expect_str "reconcile(ไฟล์ต้นฉบับ) ยังตรงทุกข้อ ก่อนบันทึก" "$(ACCEPT=false recf "$tmp/sh-doc.json" "$SG" "$tmp/sh-side.json" | tr '\n' ';')" ""
q -tA -c "$(as_sql "$SOWN" "$SG" "select $S.app_export_garage()")" | tail -1 > "$tmp/exp1.json"
expect_str "เจ้าของ export ผ่าน RLS ได้ข้อมูลเท่ากับฝั่งระบบ" "$(md5sum < "$tmp/exp1.json" | cut -c1-12)" "$(md5sum < "$tmp/exp0.json" | cut -c1-12)"
expect_str "export → ตรวจด้วย reconcile (export คือภาพเดียวกับข้อมูลต้นฉบับ): ตรงทุกข้อ" "$(ACCEPT=false recf "$tmp/exp1.json" "$SG" "$tmp/sh-side.json" | tr '\n' ';')" ""
JIDS0="$(val "select md5(string_agg(legacy_id||'='||job_id, ',' order by legacy_id)) from $S.jobs where garage_id='$SG'")"
q -c "insert into $S.payments (garage_id, branch_id, job_id, amount) select garage_id, branch_id, job_id, 123 from $S.jobs where garage_id='$SG' order by legacy_id limit 1" >/dev/null
LINKED0="$(val "select count(*) from $S.stock_moves where garage_id='$SG' and job_id is not null")"
out="$(asf "$SOWN" "$SG" "select $S.app_save_garage(:'d'::jsonb)" "$tmp/exp1.json" | tail -1)"
[[ "$out" =~ ^20[0-9]{2}-.*Z$ ]] && ok "เจ้าของบันทึกทั้งอู่ได้ (คืน savedAt ใหม่)" || bad "app_save_garage" "$out"
expect_eq "job_id เดิมคงอยู่ทุกใบ" "select md5(string_agg(legacy_id||'='||job_id, ',' order by legacy_id)) from $S.jobs where garage_id='$SG'" "$JIDS0"
expect_eq "การรับเงินยังอยู่และผูกใบงานเดิม" "select count(*) from $S.payments p join $S.jobs j using (garage_id, job_id) where p.garage_id='$SG' and p.amount=123" "1"
q -c "delete from $S.payments where garage_id='$SG' and amount=123" >/dev/null
expect_str "หลังบันทึก: reconcile ไฟล์ต้นฉบับยังตรงทุกข้อ (ไม่มีข้อมูลหาย/เพี้ยน)" "$(ACCEPT=false recf "$tmp/sh-doc.json" "$SG" "$tmp/sh-side.json" | tr '\n' ';')" ""
expect_eq "การตัดสต็อกยังผูกใบงานครบ" "select count(*) from $S.stock_moves where garage_id='$SG' and job_id is not null" "$LINKED0"
q -tA -c "select $S.app_export_garage('$SG')" > "$tmp/exp2.json"
node -e 'const fs=require("fs");const f=p=>{const d=JSON.parse(fs.readFileSync(p,"utf8")); delete d.savedAt; return d;}; const a=f(process.argv[1]), b=f(process.argv[2]); const walk=(x,y,p)=>{ if (JSON.stringify(x)===JSON.stringify(y)) return; if (x&&y&&typeof x==="object"&&typeof y==="object") { for (const k of new Set([...Object.keys(x),...Object.keys(y)])) walk(x[k],y[k],p+"."+k); } else console.error("DIFF", p, JSON.stringify(x)?.slice(0,80), JSON.stringify(y)?.slice(0,80)); }; walk(a,b,"");' "$tmp/exp1.json" "$tmp/exp2.json" 2>&1 | head -8
expect_str "export ซ้ำหลังบันทึก = ก่อนบันทึก ทุกไบต์ (ยกเว้น savedAt; id ย่อยทุกตัวคงที่) — ไปกลับคงที่" "$(node -e 'const f=p=>{const d=JSON.parse(require("fs").readFileSync(p,"utf8")); delete d.savedAt; return JSON.stringify(d);}; console.log(f(process.argv[1])===f(process.argv[2]))' "$tmp/exp1.json" "$tmp/exp2.json")" "true"
node -e 'const fs=require("fs"); const d=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); d.jobs[0].notes="แก้จากแอป"; d.jobs.push({...d.jobs[1], id:"new-from-app", jobNumber:"APP-0001", claims:[], damages:[], docs:[]}); d.customers.push({id:"cust-app", name:"ลูกค้าใหม่", phone:"0800000000", lineId:"", email:"", address:"", notes:"", createdAt:""}); fs.writeFileSync(process.argv[2], JSON.stringify(d));' "$tmp/exp2.json" "$tmp/exp3.json"
asf "$SOWN" "$SG" "select $S.app_save_garage(:'d'::jsonb)" "$tmp/exp3.json" >/dev/null
expect_eq "แก้ใบงาน/เพิ่มใบงาน/เพิ่มลูกค้าจากแอป แล้วอยู่ในตารางจริง" "select (select notes from $S.jobs where garage_id='$SG' and legacy_id=(select legacy_id from $S.jobs where garage_id='$SG' and notes='แก้จากแอป'))||'/'||(select count(*) from $S.jobs where garage_id='$SG')||'/'||(select count(*) from $S.customers where garage_id='$SG' and legacy_id='cust-app')" "แก้จากแอป/81/1"
expect_eq "ตัวนับเลขงานไม่ถอยหลังหลังบันทึก" "select count(*) from $S.job_counters where garage_id='$SG' and prefix='APP-' and last_number=1" "1"
out="$(asf "$SOWN" "$SG" "select $S.app_save_garage(:'d'::jsonb, '2000-01-01T00:00:00.000Z')" "$tmp/exp3.json")"
grep -q "โหลดใหม่" <<<"$out" && ok "บันทึกทับข้อมูลที่ถูกแก้จากอีกเครื่อง: ปฏิเสธ (savedAt ไม่ตรง)" || bad "stale save" "$out"
# บทบาทอื่นในอู่เดียวกัน (สมาชิกใหม่: บัญชี / ช่าง / viewer)
SACC="$(val "select gen_random_uuid()")"; SMECH="$(val "select gen_random_uuid()")"; SVIEW="$(val "select gen_random_uuid()")"
q -c "insert into $S.app_users (auth_user_id, email) values ('$SACC','s-acc@example.test'),('$SMECH','s-mech@example.test'),('$SVIEW','s-view@example.test');
insert into $S.memberships (garage_id, user_id, role) select '$SG', user_id, case email when 's-acc@example.test' then 'accountant' when 's-mech@example.test' then 'mechanic' else 'viewer' end from $S.app_users where email like 's-%@example.test';
update $S.staff set user_id=(select user_id from $S.app_users where email='s-mech@example.test') where garage_id='$SG' and staff_id=(select staff_id from $S.job_assignments where garage_id='$SG' and duty='mechanic' group by staff_id order by count(*) desc limit 1);" >/dev/null
q -tA -c "$(as_sql "$SOWN" "$SG" "select $S.app_export_garage()")" | tail -1 > "$tmp/sg.json"
node -e 'const fs=require("fs"); const d=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); d.shop.name="แอบเปลี่ยนชื่อ"; d.shop.stockItems=[]; d.shop.stockMoves=[]; fs.writeFileSync(process.argv[2], JSON.stringify(d));' "$tmp/sg.json" "$tmp/sg-acc.json"
GSTOCK0="$(val "select count(*)||'/'||(select count(*) from $S.stock_moves where garage_id='$SG') from $S.stock_items where garage_id='$SG'")"
GNAME0="$(val "select name from $S.garages where garage_id='$SG'")"
out="$(asf "$SACC" "$SG" "select $S.app_save_garage(:'d'::jsonb)" "$tmp/sg-acc.json" | tail -1)"
[[ "$out" =~ Z$ ]] && ok "บัญชีบันทึกงานได้" || bad "accountant save" "$out"
expect_eq "บัญชี (สต็อกอ่านอย่างเดียว) บันทึกแล้วสต็อกไม่ถูกแตะ" "select count(*)||'/'||(select count(*) from $S.stock_moves where garage_id='$SG') from $S.stock_items where garage_id='$SG'" "$GSTOCK0"
expect_eq "บัญชี (ไม่ใช่ admin) เปลี่ยนชื่ออู่/ตั้งค่าไม่ได้" "select name from $S.garages where garage_id='$SG'" "$GNAME0"
expect_eq "บัญชี export เห็นสต็อก (อ่านอย่างเดียว)" "$(as_sql $SACC $SG "select jsonb_array_length($S.app_export_garage() -> 'shop' -> 'stockItems') > 0")" "t"
expect_eq "ช่าง export เห็นเฉพาะใบงานที่ได้รับ (น้อยกว่าทั้งอู่ แต่ไม่ว่าง) และไม่เห็นสต็อก" "$(as_sql $SMECH $SG "select (jsonb_array_length($S.app_export_garage() -> 'jobs') between 1 and 80)||'/'||jsonb_array_length($S.app_export_garage() -> 'shop' -> 'stockItems')")" "true/0"
expect_fail "ช่างบันทึกทั้งอู่ไม่ได้ (จะลบงานที่มองไม่เห็น)" "$(as_sql $SMECH $SG "select $S.app_save_garage('{\"shop\":{},\"jobs\":[]}')")" "ไม่มีสิทธิ์บันทึก"
expect_fail "viewer บันทึกไม่ได้" "$(as_sql $SVIEW $SG "select $S.app_save_garage('{\"shop\":{},\"jobs\":[]}')")" "ไม่มีสิทธิ์บันทึก"
expect_fail "ไม่ได้เลือกอู่ → บันทึกไม่ได้" "$(as_sql $SOWN - "select $S.app_save_garage('{\"shop\":{},\"jobs\":[]}')")" "ยังไม่ได้เลือกอู่"
expect_fail "เจ้าของอู่ A บันทึกลงอู่ที่ไม่ใช่สมาชิกไม่ได้" "$(as_sql $OA $SG "select $S.app_save_garage('{\"shop\":{},\"jobs\":[]}')")" "ไม่มีสิทธิ์บันทึก"
expect_fail "ผู้ใช้ทั่วไปเรียก _import_into ตรง ๆ ไม่ได้" "$(as_sql $SOWN $SG "select $S._import_into('$SG', '$SG', '{}', '{}', true)")" "permission denied"
# ── 10b) app_save_job: บันทึกทีละใบงาน (ทุกบทบาทยกเว้น viewer ; ช่าง/ผู้รับเหมาเฉพาะใบที่เห็น ; ไม่ลบใบอื่น ; ไม่แตะสต็อก) ──
echo "== 10b) บันทึกทีละใบงาน (app_save_job)"
jpick() { node -e 'const fs=require("fs"); const d=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); const pick=process.argv[2]; let j; if (pick.startsWith("id=")) j=d.jobs.find(x=>x.id===pick.slice(3)); else j=d.jobs[Number(pick)]; if (process.argv[4]) j={...j, ...JSON.parse(process.argv[4])}; fs.writeFileSync(process.argv[3], JSON.stringify(j)); console.log(j.id);' "$@"; }
q -tA -c "$(as_sql "$SMECH" "$SG" "select $S.app_export_garage()")" | tail -1 > "$tmp/mech.json"
q -tA -c "$(as_sql "$SOWN" "$SG" "select $S.app_export_garage()")" | tail -1 > "$tmp/own.json"
MJ="$(jpick "$tmp/mech.json" 0 "$tmp/mj.json" '{"notes":"ช่างบันทึกเอง","status":"repairing"}')"
OTHER="$(node -e 'const fs=require("fs"); const m=new Set(JSON.parse(fs.readFileSync(process.argv[1],"utf8")).jobs.map(j=>j.id)); const o=JSON.parse(fs.readFileSync(process.argv[2],"utf8")).jobs.find(j=>!m.has(j.id)); console.log(o.id)' "$tmp/mech.json" "$tmp/own.json")"
JCOUNT0="$(val "select count(*) from $S.jobs where garage_id='$SG'")"
MJID0="$(val "select job_id from $S.jobs where garage_id='$SG' and legacy_id='$MJ'")"
OTHERS0="$(val "select md5(string_agg($S._export_job(j)::text, ',' order by legacy_id)) from $S.jobs j where garage_id='$SG' and legacy_id<>'$MJ'")"
q -c "insert into $S.payments (garage_id, branch_id, job_id, amount) select garage_id, branch_id, job_id, 77 from $S.jobs where garage_id='$SG' and legacy_id='$MJ'" >/dev/null
out="$(asf "$SMECH" "$SG" "select $S.app_save_job(:'d'::jsonb)" "$tmp/mj.json" | tail -1)"
[[ "$out" =~ ^20[0-9]{2}-.*Z$ ]] && ok "ช่างบันทึกใบงานที่ได้รับมอบหมายได้ (คืน savedAt)" || bad "mechanic app_save_job" "$out"
expect_eq "ค่าที่ช่างแก้อยู่ในตารางจริง" "select notes||'/'||status from $S.jobs where garage_id='$SG' and legacy_id='$MJ'" "ช่างบันทึกเอง/repairing"
expect_eq "job_id เดิมของใบที่ช่างบันทึกคงที่" "select job_id from $S.jobs where garage_id='$SG' and legacy_id='$MJ'" "$MJID0"
expect_eq "จำนวนใบงานทั้งอู่ไม่เปลี่ยน (ไม่ลบใบที่ช่างมองไม่เห็น)" "select count(*) from $S.jobs where garage_id='$SG'" "$JCOUNT0"
expect_eq "ใบงานอื่นทุกใบไม่เปลี่ยนแม้แต่ไบต์เดียว" "select md5(string_agg($S._export_job(j)::text, ',' order by legacy_id)) from $S.jobs j where garage_id='$SG' and legacy_id<>'$MJ'" "$OTHERS0"
expect_eq "การรับเงินของใบนั้นยังอยู่และผูกใบเดิม" "select count(*) from $S.payments where garage_id='$SG' and amount=77 and job_id='$MJID0'" "1"
q -c "delete from $S.payments where garage_id='$SG' and amount=77" >/dev/null
expect_eq "ช่างยังเห็นใบงานนี้หลังบันทึก (การมอบหมายคงอยู่)" "$(as_sql $SMECH $SG "select count(*) from $S.jobs where legacy_id='$MJ'")" "1"
expect_eq "สต็อกไม่ถูกแตะจากการบันทึกของช่าง" "select count(*)||'/'||(select count(*) from $S.stock_moves where garage_id='$SG') from $S.stock_items where garage_id='$SG'" "$GSTOCK0"
expect_eq "ช่างยังอ่านสต็อกไม่ได้ (0/0)" "$(as_sql $SMECH $SG "select (select count(*) from $S.stock_items)||'/'||(select count(*) from $S.stock_moves)")" "0/0"
expect_fail "ช่างเขียนสต็อกไม่ได้" "$(as_sql $SMECH $SG "insert into $S.stock_items (garage_id, branch_id, name) values ('$SG', '$(val "select branch_id from $S.branches where garage_id='$SG' and is_main")', 'x')")" "row-level security"
jpick "$tmp/own.json" "id=$OTHER" "$tmp/oj.json" '{"notes":"ช่างแอบแก้"}' >/dev/null
expect_fail "ช่างบันทึกใบงานที่ไม่ได้รับมอบหมายไม่ได้" "$(asf "$SMECH" "$SG" "select $S.app_save_job(:'d'::jsonb)" "$tmp/oj.json")" "ไม่มีสิทธิ์บันทึกใบงานนี้"
expect_eq "…และใบนั้นไม่ถูกแก้" "select count(*) from $S.jobs where garage_id='$SG' and notes='ช่างแอบแก้'" "0"
jpick "$tmp/mech.json" 0 "$tmp/mnew.json" '{"id":"mech-new-job","jobNumber":"MECH-0001"}' >/dev/null
expect_fail "ช่างสร้างใบงานใหม่ไม่ได้" "$(asf "$SMECH" "$SG" "select $S.app_save_job(:'d'::jsonb)" "$tmp/mnew.json")" "ไม่มีสิทธิ์สร้างใบงานใหม่"
expect_fail "viewer บันทึกใบงานไม่ได้" "$(asf "$SVIEW" "$SG" "select $S.app_save_job(:'d'::jsonb)" "$tmp/mj.json")" "ไม่มีสิทธิ์บันทึกใบงานนี้"
expect_fail "เจ้าของอู่อื่นบันทึกใบงานอู่นี้ไม่ได้" "$(asf "$OA" "$SG" "select $S.app_save_job(:'d'::jsonb)" "$tmp/mj.json")" "ไม่มีสิทธิ์"
expect_fail "ใบงานไม่มี id → ปฏิเสธ" "$(as_sql $SOWN $SG "select $S.app_save_job('{\"notes\":\"x\"}')")" "ต้องมี id"
q -tA -c "$(as_sql "$SOWN" "$SG" "select $S.app_export_garage()")" | tail -1 > "$tmp/own2.json"
jpick "$tmp/own2.json" "id=$OTHER" "$tmp/oj2.json" >/dev/null
OJ0="$(val "select md5($S._export_job(j)::text) from $S.jobs j where garage_id='$SG' and legacy_id='$OTHER'")"
out="$(asf "$SOWN" "$SG" "select $S.app_save_job(:'d'::jsonb)" "$tmp/oj2.json" | tail -1)"
[[ "$out" =~ Z$ ]] && ok "เจ้าของบันทึกทีละใบได้" || bad "owner app_save_job" "$out"
expect_eq "บันทึกใบเดิมไปกลับ: export ใบนั้นเหมือนเดิมทุกไบต์" "select md5($S._export_job(j)::text) from $S.jobs j where garage_id='$SG' and legacy_id='$OTHER'" "$OJ0"
jpick "$tmp/own2.json" "id=$OTHER" "$tmp/onew.json" '{"id":"owner-new-job","jobNumber":"APP-0002","claims":[],"damages":[],"docs":[]}' >/dev/null
asf "$SOWN" "$SG" "select $S.app_save_job(:'d'::jsonb)" "$tmp/onew.json" >/dev/null
expect_eq "เจ้าของสร้างใบงานใหม่ทีละใบได้ (เพิ่ม 1 ใบ)" "select count(*) from $S.jobs where garage_id='$SG'" "$((JCOUNT0 + 1))"
jpick "$tmp/own2.json" "id=$OTHER" "$tmp/aj.json" '{"notes":"บัญชีแก้ใบเดียว"}' >/dev/null
out="$(asf "$SACC" "$SG" "select $S.app_save_job(:'d'::jsonb)" "$tmp/aj.json" | tail -1)"
[[ "$out" =~ Z$ ]] && ok "บัญชีบันทึกทีละใบได้" || bad "accountant app_save_job" "$out"
expect_eq "บัญชีแก้ใบเดียว อยู่ในตาราง" "select count(*) from $S.jobs where garage_id='$SG' and notes='บัญชีแก้ใบเดียว'" "1"
expect_eq "authenticated เรียก app_save_job ได้ (ตรวจสิทธิ์ข้างใน)" "select has_function_privilege('authenticated', '$S.app_save_job(jsonb)', 'execute')" "t"
# ── app_set_member: เจ้าของจัดการพนักงาน ──
SGH="$(val "select branch_id from $S.branches where garage_id='$SG' and is_main")"
expect_ok "เจ้าของเพิ่มพนักงานใหม่ด้วยอีเมล (บทบาทช่าง สาขาหลัก)" "$(as_sql $SOWN $SG "select $S.app_set_member('New.Tech@Example.test', 'mechanic', '$SGH', true)")"
expect_eq "สมาชิกใหม่: อีเมลเก็บตัวเล็ก บทบาท/สาขา/สถานะถูก" "select m.role||'/'||(m.branch_id='$SGH')||'/'||m.active from $S.memberships m join $S.app_users u using (user_id) where m.garage_id='$SG' and u.email='new.tech@example.test'" "mechanic/true/true"
expect_ok "เจ้าของเปลี่ยนบทบาทและระงับพนักงานได้" "$(as_sql $SOWN $SG "select $S.app_set_member('new.tech@example.test', 'accountant', null, false)")"
expect_eq "แก้แถวเดิม ไม่สร้างซ้ำ" "select count(*)||'/'||max(m.role)||'/'||bool_and(not m.active) from $S.memberships m join $S.app_users u using (user_id) where m.garage_id='$SG' and u.email='new.tech@example.test'" "1/accountant/true"
expect_fail "ตั้งเจ้าของเพิ่มผ่าน app_set_member ไม่ได้" "$(as_sql $SOWN $SG "select $S.app_set_member('x2@example.test', 'owner')")" "บทบาทไม่ถูกต้อง"
expect_fail "บทบาทแปลก ๆ ไม่ได้" "$(as_sql $SOWN $SG "select $S.app_set_member('x2@example.test', 'superuser')")" "บทบาทไม่ถูกต้อง"
expect_fail "อีเมลผิดรูปแบบไม่ได้" "$(as_sql $SOWN $SG "select $S.app_set_member('ไม่ใช่อีเมล', 'viewer')")" "อีเมลไม่ถูกต้อง"
expect_fail "สาขาของอู่อื่นใช้ไม่ได้" "$(as_sql $SOWN $SG "select $S.app_set_member('x2@example.test', 'viewer', '$HB')")" "ไม่พบสาขา"
SOWN_EMAIL="$(val "select email from $S.app_users where auth_user_id='$SOWN'")"
expect_fail "ลดสิทธิ์เจ้าของอู่ผ่าน app_set_member ไม่ได้" "$(as_sql $SOWN $SG "select $S.app_set_member('$SOWN_EMAIL', 'viewer')")" "เป็นเจ้าของอู่"
expect_fail "นักบัญชีจัดการพนักงานไม่ได้" "$(as_sql $SACC $SG "select $S.app_set_member('x3@example.test', 'viewer')")" "เฉพาะเจ้าของอู่"
expect_fail "ช่างจัดการพนักงานไม่ได้" "$(as_sql $SMECH $SG "select $S.app_set_member('x3@example.test', 'viewer')")" "เฉพาะเจ้าของอู่"
expect_fail "ยังไม่เลือกอู่ → จัดการพนักงานไม่ได้" "$(as_sql $SOWN - "select $S.app_set_member('x3@example.test', 'viewer')")" "ยังไม่ได้เลือกอู่"
expect_fail "เจ้าของอู่อื่นจัดการพนักงานอู่นี้ไม่ได้" "$(as_sql $OA $SG "select $S.app_set_member('x3@example.test', 'viewer')")" "เฉพาะเจ้าของอู่"
expect_eq "ไม่มีสมาชิก x2/x3 หลุดเข้าไป" "select count(*) from $S.memberships m join $S.app_users u using (user_id) where u.email in ('x2@example.test','x3@example.test')" "0"
# ── 10c) ประวัติการแก้ไข (app_append_history / app_read_history) ──
echo "== 10c) ประวัติการแก้ไข: บันทึก/อ่านตามอู่ + RLS + ช่างเห็นเฉพาะใบของตน + import ประวัติเดิม"
HE() { node -e 'console.log(JSON.stringify(Object.assign({id:process.argv[1],at:new Date().toISOString(),jobId:process.argv[2],jobNumber:"JN-"+process.argv[2],plate:"กข 1234",advisor:"ที่ปรึกษา",crew:["ช่าง ก"],createdByName:"",actor:{email:"fake@evil.test",staffName:"ผู้ทดสอบ",role:"advisor",deviceLabel:"เครื่องทดสอบ",ip:""},action:"update",changes:[{field:"notes",label:"หมายเหตุ",from:"ก",to:"ข"}]},process.argv[3]?JSON.parse(process.argv[3]):{})))' "$@"; }
HFROM="2000-01-01T00:00:00Z"; HTO="2100-01-01T00:00:00Z"
hread() { as_sql "$1" "$2" "select jsonb_array_length($S.app_read_history('$HFROM','$HTO'))"; }
H0="$(val "select count(*) from $S.job_history where garage_id='$SG'")"
[ "$H0" -gt 0 ] && ok "ประวัติเดิมที่ import เข้ามา ($H0 รายการ) อยู่ในตาราง" || bad "ไม่มีประวัติ import" "$H0"
expect_eq "ประวัติที่ import ทุกแถวเก็บ id ใบงานเดิม (job_legacy_id)" "select count(*) filter (where job_legacy_id <> '') from $S.job_history where garage_id='$SG'" "$H0"
expect_eq "อ่านประวัติเดิมผ่าน app_read_history (เจ้าของอู่) ครบทุกรายการ" "$(hread $SOWN $SG)" "$H0"
M0="$(val "$(hread $SMECH $SG | sed 's/select jsonb_array_length/select jsonb_array_length/')" | tail -1)"
expect_ok "ช่างบันทึกประวัติใบที่ได้รับมอบหมายได้" "$(as_sql $SMECH $SG "select $S.app_append_history('$(HE hm1 "$MJ")'::jsonb)")"
expect_eq "แถวประวัติถูกต้อง: อู่/ใบงาน/เลขงาน/ผู้แก้" "select garage_id=('$SG')::uuid and job_id='$MJID0' and job_no='JN-$MJ' and action='update' and actor->>'staffName'='ผู้ทดสอบ' from $S.job_history where legacy_id='hm1'" "t"
expect_eq "อีเมลผู้แก้ถูกตั้งจากบัญชีที่ล็อกอิน ไม่เชื่อค่าที่ส่งมา" "select actor->>'email' from $S.job_history where legacy_id='hm1'" "s-mech@example.test"
expect_ok "บันทึก id ซ้ำ = ไม่เพิ่มแถว" "$(as_sql $SMECH $SG "select $S.app_append_history('$(HE hm1 "$MJ")'::jsonb)")"
expect_eq "…ยังมีแถวเดียว" "select count(*) from $S.job_history where garage_id='$SG' and legacy_id='hm1'" "1"
expect_fail "ช่างบันทึกประวัติใบที่ไม่ได้มอบหมายไม่ได้" "$(as_sql $SMECH $SG "select $S.app_append_history('$(HE hx1 "$OTHER")'::jsonb)")" "ไม่มีสิทธิ์บันทึกประวัติ"
expect_fail "ช่างบันทึกประวัติใบที่ไม่มีอยู่ไม่ได้" "$(as_sql $SMECH $SG "select $S.app_append_history('$(HE hx2 gone-job)'::jsonb)")" "ไม่มีสิทธิ์บันทึกประวัติ"
expect_fail "viewer บันทึกประวัติไม่ได้" "$(as_sql $SVIEW $SG "select $S.app_append_history('$(HE hx3 "$MJ")'::jsonb)")" "ไม่มีสิทธิ์บันทึกประวัติ"
expect_fail "เจ้าของอู่อื่นบันทึกประวัติอู่นี้ไม่ได้" "$(as_sql $OB $SG "select $S.app_append_history('$(HE hx4 "$MJ")'::jsonb)")" "ไม่มีสิทธิ์"
expect_fail "ยังไม่เลือกอู่ → บันทึกประวัติไม่ได้" "$(as_sql $SOWN - "select $S.app_append_history('$(HE hx5 "$MJ")'::jsonb)")" "ยังไม่ได้เลือกอู่"
expect_fail "รายการไม่มี id/jobId → ปฏิเสธ" "$(as_sql $SOWN $SG "select $S.app_append_history('{\"action\":\"update\"}'::jsonb)")" "ต้องมี id และ jobId"
expect_eq "ไม่มีแถวหลุดจากการบันทึกที่ถูกปฏิเสธ" "select count(*) from $S.job_history where garage_id='$SG'" "$((H0 + 1))"
expect_ok "เจ้าของบันทึกประวัติใบอื่นได้" "$(as_sql $SOWN $SG "select $S.app_append_history('$(HE ho1 "$OTHER")'::jsonb)")"
expect_ok "เจ้าของบันทึกประวัติ 'ลบใบงาน' (ใบที่ไม่มีแล้ว) ได้" "$(as_sql $SOWN $SG "select $S.app_append_history('$(HE ho2 gone-job '{"action":"delete"}')'::jsonb)")"
expect_ok "บัญชีบันทึกประวัติได้" "$(as_sql $SACC $SG "select $S.app_append_history('$(HE ha1 "$OTHER")'::jsonb)")"
expect_eq "เจ้าของอ่านทั้งอู่ (เดิม + 4 รายการใหม่)" "$(hread $SOWN $SG)" "$((H0 + 4))"
expect_eq "viewer อ่านทั้งอู่ได้" "$(hread $SVIEW $SG)" "$((H0 + 4))"
expect_eq "ช่างเห็นเฉพาะประวัติใบของตน (เดิมของใบตน + 1) ไม่ใช่ทั้งอู่" "$(hread $SMECH $SG)" "$((M0 + 1))"
[ "$M0" -lt "$H0" ] && ok "ช่างเห็นน้อยกว่าทั้งอู่ ($M0 < $H0)" || bad "ช่างเห็นประวัติทั้งอู่" "$M0 / $H0"
expect_eq "รายการของใบที่ลบแล้วยังบอก jobId เดิม" "$(as_sql $SOWN $SG "select e->>'jobId'||'/'||(e->>'action') from jsonb_array_elements($S.app_read_history('$HFROM','$HTO')) e where e->>'id'='ho2'")" "gone-job/delete"
expect_eq "อ่านเรียงใหม่→เก่า และกรองช่วงเวลา (ช่วงอนาคต = 0)" "$(as_sql $SOWN $SG "select jsonb_array_length($S.app_read_history('2090-01-01','2100-01-01'))")" "0"
expect_fail "เจ้าของอู่อื่นอ่านประวัติอู่นี้ไม่ได้" "$(hread $OB $SG)" "ไม่มีสิทธิ์"
expect_fail "ยังไม่เลือกอู่ → อ่านประวัติไม่ได้" "$(hread $SOWN -)" "ยังไม่ได้เลือกอู่"
expect_eq "RLS ตรง: ช่าง/ผู้รับเหมาอ่านตาราง job_history ตรง ๆ ไม่ได้ (ต้องผ่านฟังก์ชันที่จำกัดเฉพาะใบของตน)" "$(as_sql $SMECH $SG "select count(*) from $S.job_history")" "0"
expect_eq "RLS ตรง: เจ้าของอ่านตารางตรงได้ครบ" "$(as_sql $SOWN $SG "select count(*) from $S.job_history")" "$((H0 + 4))"
expect_eq "RLS ตรง: ผู้ใช้ที่ไม่มีสิทธิ์ในอู่ได้ 0 แถว" "$(as_sql $OB $SG "select count(*) from $S.job_history")" "0"
expect_fail "แก้ประวัติเป็นของอู่อื่นไม่ได้ (forbid_garage_change)" "update $S.job_history set garage_id='$GB' where legacy_id='hm1'" "garage"
asf "$SOWN" "$SG" "select $S.app_save_job(:'d'::jsonb)" "$tmp/mj.json" >/dev/null
expect_eq "บันทึกใบงานซ้ำ: ประวัติยังผูกใบเดิม (job_id คงที่)" "select job_id from $S.job_history where legacy_id='hm1'" "$MJID0"
expect_eq "authenticated เรียกฟังก์ชันประวัติได้ ; anon/public ไม่ได้" "select has_function_privilege('authenticated', '$S.app_append_history(jsonb)', 'execute') and has_function_privilege('authenticated', '$S.app_read_history(timestamptz, timestamptz)', 'execute') and not has_function_privilege('anon', '$S.app_append_history(jsonb)', 'execute') and not has_function_privilege('anon', '$S.app_read_history(timestamptz, timestamptz)', 'execute')" "t"
q -c "delete from $S.job_history where garage_id='$SG' and legacy_id in ('hm1','ho1','ho2','ha1')" >/dev/null

# ── คอนโซล: สำรอง → แก้ → กู้คืน (อู่ที่มีข้อมูลจริงขนาดใหญ่) ──
SSLUG="$(val "select slug from $S.garages where garage_id='$SG'")"
q -c "select $S.ensure_app_user('$PADM', 'padmin@example.test'); select $S.grant_platform_admin('padmin@example.test', 'ทดสอบ')" >/dev/null
SJ0="$(val "select md5(($S.app_export_garage('$SG') -> 'jobs')::text)")"
SSN="$(q -tA -c "$(as_sql $PADM - "select $S.platform_snapshot_garage('$SG', 'ทดสอบกู้คืน')")" 2>&1 | tail -1)"
[[ "$SSN" =~ ^[0-9a-f-]{36}$ ]] && ok "ผู้ดูแลสำรองอู่ขนาดใหญ่ได้" || bad "platform_snapshot_garage (shaped)" "$SSN"
q -c "update $S.jobs set notes = notes || ' แก้ทดสอบ' where garage_id='$SG' and job_id = (select job_id from $S.jobs where garage_id='$SG' order by legacy_id limit 1)" >/dev/null
expect_str "แก้ข้อมูลแล้ว export ไม่ตรงชุดสำรอง" "$( [ "$(val "select md5(($S.app_export_garage('$SG') -> 'jobs')::text)")" = "$SJ0" ] && echo same || echo diff)" "diff"
SAFE="$(q -tA -c "$(as_sql $PADM - "select $S.platform_restore_snapshot('$SG', '$SSN', '$SSLUG')")" 2>&1 | tail -1)"
[[ "$SAFE" =~ ^[0-9a-f-]{36}$ ]] && ok "ผู้ดูแลกู้คืนอู่จากชุดสำรองได้ (สำรองอัตโนมัติก่อนเขียนทับ)" || bad "platform_restore_snapshot" "$SAFE"
expect_str "หลังกู้คืน ใบงานตรงกับชุดสำรองทุกไบต์" "$(val "select md5(($S.app_export_garage('$SG') -> 'jobs')::text)")" "$SJ0"
expect_eq "ชุดสำรองอัตโนมัติก่อนกู้คืนถูกเก็บไว้" "select count(*) from $S.platform_snapshots where garage_id='$SG' and note like 'อัตโนมัติก่อนกู้คืน%'" "1"
RLEFT="$(q -tA -c "$(as_sql $PADM "$SG" "select $S.platform_restore_snapshot('$SG', '$SSN', '$SSLUG') is not null; select 'flag=' || coalesce(current_setting('$S.platform_restore', true), '')")" 2>&1 | tail -1)"
expect_str "โหมดกู้คืนไม่ค้างหลังจบ (ค่าในธุรกรรมถูกล้าง)" "$RLEFT" "flag="
q -c "delete from $S.platform_snapshots where garage_id='$SG'" >/dev/null

# ── undo_import ย้อนกลับอู่ที่ย้ายสำเร็จ ──
SBATCH="$(val "select batch_id from $S.import_batches where garage_id='$SG'")"
expect_eq "undo_import ย้อนอู่ที่ย้ายเข้ามาได้ ไม่เหลือข้อมูลของอู่" "select $S.undo_import('$SBATCH')" "$SG"
expect_eq "ไม่เหลือแถวใดของอู่ shaped" "select (select count(*) from $S.jobs where garage_id='$SG')+(select count(*) from $S.media where garage_id='$SG')+(select count(*) from $S.stock_moves where garage_id='$SG')" "0"

echo
echo "สรุป: ผ่าน $pass  ไม่ผ่าน $fail"
[ "$fail" = 0 ]
