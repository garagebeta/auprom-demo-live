#!/usr/bin/env bash
# ทดสอบ SQL ของ auprom v2 บน Postgres ชั่วคราวในเครื่อง (ไม่ต่อฐานข้อมูลจริงใด ๆ)
# ใช้: scripts/test-schema-v2.sh   (ต้องมี initdb/pg_ctl/psql: ตั้ง PGBIN=/path/to/pg/bin หรือให้อยู่ใน PATH)
# ลำดับ: base → v2 → v2 ซ้ำ → backfill → validate → not null → swap counter → rollback → rollback ซ้ำ → v2 อีกรอบ
# ทดสอบทั้ง schema auprom และ auprom_dev  ออกด้วยรหัส 0 เมื่อผ่านทั้งหมด
set -uo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
mig="$root/supabase/migrations"; rb="$root/supabase/rollbacks"; man="$root/supabase/manual"

if [ -z "${PGBIN:-}" ]; then
  if command -v pg_ctl >/dev/null 2>&1; then PGBIN="$(dirname "$(command -v pg_ctl)")"
  else PGBIN="$(ls -d /usr/lib/postgresql/*/bin /workspace/*/pgsql/*/bin 2>/dev/null | tail -1)"; fi
fi
for b in initdb pg_ctl psql pg_dump; do
  [ -x "$PGBIN/$b" ] || { echo "ไม่พบ $b (ตั้ง PGBIN)"; exit 2; }
done

tmp="$(mktemp -d)"; sock="$tmp/sock"; mkdir -p "$sock"
port=$((55000 + RANDOM % 900))
cleanup() { "$PGBIN/pg_ctl" -D "$tmp/data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
"$PGBIN/initdb" -D "$tmp/data" -U postgres --auth=trust >/dev/null
"$PGBIN/pg_ctl" -D "$tmp/data" -o "-p $port -k $sock -c listen_addresses=''" -l "$tmp/pg.log" start -w >/dev/null || { cat "$tmp/pg.log"; exit 2; }

psqlq() { "$PGBIN/psql" -X -q -h "$sock" -p "$port" -U postgres -v ON_ERROR_STOP=1 "$@"; }
q() { psqlq -d "$DB" "$@"; }
DB=t
psqlq -d postgres -c "create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; create schema if not exists auth;" >/dev/null
psqlq -d postgres -c "create database t" >/dev/null
psqlq -d postgres -c "create database t2" >/dev/null

pass=0; fail=0
ok()  { pass=$((pass+1)); printf '  ok   %s\n' "$1"; }
bad() { fail=$((fail+1)); printf '  FAIL %s\n       %s\n' "$1" "$2"; }
expect_ok() { # desc sql
  local out; if out="$(q -c "$2" 2>&1)"; then ok "$1"; else bad "$1" "$out"; fi; }
expect_fail() { # desc sql pattern
  local out; if out="$(q -c "$2" 2>&1)"; then bad "$1" "ควร error แต่ผ่าน"; elif grep -q -- "$3" <<<"$out"; then ok "$1"; else bad "$1" "error ไม่ตรง ($3): $out"; fi; }
expect_eq() { # desc sql expected
  local out; out="$(q -tAc "$2" 2>&1)"; if [ "$out" = "$3" ]; then ok "$1"; else bad "$1" "ได้ '$out' คาดว่า '$3'"; fi; }
file_ok() { # desc file
  local out; if out="$(q -f "$2" 2>&1)"; then ok "$1"; else bad "$1" "$out"; fi; }
file_fail() { # desc file pattern
  local out; if out="$(q -f "$2" 2>&1)"; then bad "$1" "ควร error แต่ผ่าน"; elif grep -q -- "$3" <<<"$out"; then ok "$1"; else bad "$1" "error ไม่ตรง ($3): $out"; fi; }
norm_dump() { # schema -> sorted normalized schema-only dump
  "$PGBIN/pg_dump" -h "$sock" -p "$port" -U postgres -d t --schema-only -n "$1" | grep -v -e '^--' -e '^$' -e '^\\restrict' -e '^\\unrestrict' | sed "s/$1/SCHEMA/g" | sort; }

S1=11111111-1111-1111-1111-111111111111; S2=22222222-2222-2222-2222-222222222222
B_HQ=aaaaaaaa-0000-0000-0000-00000000000a; B_2=bbbbbbbb-0000-0000-0000-00000000000b

echo "== 0) ไฟล์ที่ commit ตรงกับ template และ prod/dev ต่างกันที่ชื่อ schema เท่านั้น"
if "$root/scripts/gen-schema-v2.sh" --check >/dev/null; then ok "gen-schema-v2.sh --check"; else bad "gen-schema-v2.sh --check" "ไฟล์ไม่ตรง template"; fi
for f in "migrations/20261204090000_auprom_v2" "rollbacks/20261204090000_auprom_v2" "manual/auprom_v2_1_backfill" "manual/auprom_v2_2_validate_fks" "manual/auprom_v2_3_set_not_null" "manual/auprom_v2_4_swap_counter_unique"; do
  if diff <(sed 's/auprom_dev/auprom/g' "$root/supabase/${f}_dev.sql") "$root/supabase/${f}.sql" >/dev/null; then ok "prod=dev หลัง normalize: $f"; else bad "prod!=dev: $f" "$(diff <(sed 's/auprom_dev/auprom/g' "$root/supabase/${f}_dev.sql") "$root/supabase/${f}.sql" | head -5)"; fi
done

echo "== 1) base + ข้อมูลเดิมก่อน v2 (ทั้งสอง schema)"
DB=t
for S in auprom_dev auprom; do
  sfx=""; [ "$S" = auprom_dev ] && sfx="_dev"
  psqlq -d t -f "$mig/20261118071000_auprom${sfx}.sql" >/dev/null 2>&1 && ok "base $S" || bad "base $S" "โหลด base ไม่ได้"
  q -c "insert into $S.shops(shop_id,legacy_id) values ('$S1','s1'),('$S2','s2');
        insert into $S.vehicles(shop_id,legacy_id,plate) values ('$S1','v1','T1'),('$S2','v1','T2');
        insert into $S.jobs(shop_id,legacy_id,vehicle_legacy_id,job_no,legacy) values ('$S1','j1','v1','A-001','{}'),('$S1','j2','v1','A-002','{}'),('$S2','j3','v1','A-001','{}');
        insert into $S.job_counters(shop_id,legacy_id,last_number) values ('$S1','OP-2612-',2),('$S2','OP-2612-',1);" >/dev/null 2>&1 || bad "seed $S" "seed ไม่ผ่าน"
  norm_dump "$S" > "$tmp/base_$S.txt"
done

echo "== 2) guard + migration v2 (และรันซ้ำ)"
# guard: ฐานที่ไม่มี base ต้องหยุดอย่างสะอาด
psqlq -d t2 -c "create schema auprom_dev; create table auprom_dev.jobs(shop_id text, id text);" >/dev/null
out="$(psqlq -d t2 -f "$mig/20261204090000_auprom_v2_dev.sql" 2>&1)"; if grep -q "base schema ไม่ครบ" <<<"$out"; then ok "guard หยุดเมื่อไม่มี base (ฐานคนละโครงสร้าง)"; else bad "guard" "$out"; fi
left="$(psqlq -d t2 -tAc "select count(*) from information_schema.tables where table_schema='auprom_dev'")"; [ "$left" = 1 ] && ok "guard: ไม่เหลืออะไรค้าง" || bad "guard: เหลือตาราง $left" ""
# เลขงานซ้ำที่ยังไม่ติด flag ต้องหยุดพร้อมข้อความ
psqlq -d t2 -f "$mig/20261118071000_auprom_dev.sql" >/dev/null 2>&1; psqlq -d t2 -c "set client_min_messages=warning; drop schema auprom_dev cascade;" >/dev/null
psqlq -d t2 -f "$mig/20261118071000_auprom_dev.sql" >/dev/null 2>&1
psqlq -d t2 -c "insert into auprom_dev.shops(shop_id,legacy_id) values ('$S1','s1'); insert into auprom_dev.vehicles(shop_id,legacy_id) values ('$S1','v1');
  insert into auprom_dev.jobs(shop_id,legacy_id,vehicle_legacy_id,job_no,legacy) values ('$S1','j1','v1','Z-1','{}'),('$S1','j2','v1','Z-1','{}');" >/dev/null
out="$(psqlq -d t2 -f "$mig/20261204090000_auprom_v2_dev.sql" 2>&1)"; if grep -q "เลขงานซ้ำ" <<<"$out"; then ok "migration หยุดเมื่อมีเลขงานซ้ำเดิม"; else bad "dup precheck" "$out"; fi
cnt="$(psqlq -d t2 -tAc "select count(*) from pg_tables where schemaname='auprom_dev' and tablename='branches'")"; [ "$cnt" = 0 ] && ok "dup precheck: ไม่เหลืออะไรค้าง" || bad "dup precheck: เหลือ branches" ""

DB=t
for S in auprom_dev auprom; do
  sfx=""; [ "$S" = auprom_dev ] && sfx="_dev"
  file_ok "v2 ครั้งที่ 1 ($S)" "$mig/20261204090000_auprom_v2${sfx}.sql"
  file_ok "v2 ครั้งที่ 2 ซ้ำ ต้องผ่าน ($S)" "$mig/20261204090000_auprom_v2${sfx}.sql"
done
if diff <(norm_dump auprom_dev) <(norm_dump auprom) >/dev/null; then ok "schema หลัง v2: auprom = auprom_dev (normalize)"; else bad "schema prod!=dev" "$(diff <(norm_dump auprom_dev) <(norm_dump auprom) | head -5)"; fi

for S in auprom_dev auprom; do
  sfx=""; [ "$S" = auprom_dev ] && sfx="_dev"
  echo "== 3) ทดสอบพฤติกรรม ($S)"
  # เลขงาน
  expect_fail "เลขงานซ้ำ branch ว่างในร้านเดียวกันถูกปฏิเสธ" "insert into $S.jobs(shop_id,legacy_id,vehicle_legacy_id,job_no,legacy) values ('$S1','jx','v1','A-001','{}')" "jobs_no_null_branch"
  expect_ok "เลขงานเดียวกันคนละร้านผ่าน (ยังไม่มี branch)" "select 1 from $S.jobs where shop_id='$S2' and job_no='A-001'"
  # backfill: ต้องหยุดถ้าซ้ำหลังรวมสาขา
  q -c "insert into $S.branches(branch_id,shop_id,code,name,is_default) values ('$B_HQ','$S1','HQ','hq',true),('$B_2','$S1','B2','b2',false);
        insert into $S.jobs(shop_id,legacy_id,vehicle_legacy_id,job_no,legacy,branch_id) values ('$S1','j9','v1','A-001','{}','$B_HQ');" >/dev/null 2>&1 || bad "เตรียมกรณี backfill ซ้ำ" ""
  file_fail "backfill หยุดเมื่อเลขงานซ้ำหลังรวมสาขา" "$man/auprom_v2_1_backfill${sfx}.sql" "backfill หยุด"
  expect_eq "backfill ที่ล้มเหลวไม่แตะข้อมูล (jobs ว่าง = 3)" "select count(*) from $S.jobs where branch_id is null" "3"
  expect_eq "backfill ที่ล้มเหลวไม่สร้างสาขาของร้าน 2" "select count(*) from $S.branches where shop_id='$S2'" "0"
  q -c "delete from $S.jobs where legacy_id='j9'" >/dev/null
  file_ok "backfill สำเร็จ" "$man/auprom_v2_1_backfill${sfx}.sql"
  file_ok "backfill รันซ้ำได้" "$man/auprom_v2_1_backfill${sfx}.sql"
  expect_eq "jobs ทุกแถวมี branch_id" "select count(*) from $S.jobs where branch_id is null" "0"
  expect_eq "job_counters ทุกแถวมี branch_id" "select count(*) from $S.job_counters where branch_id is null" "0"
  expect_eq "ใช้สาขา default ที่มีอยู่ (ร้าน 1) และสร้าง main ให้ร้าน 2" "select (select count(*) from $S.jobs where shop_id='$S1' and branch_id='$B_HQ')||'/'||(select code from $S.branches where shop_id='$S2' and is_default)" "2/main"
  file_ok "validate FK" "$man/auprom_v2_2_validate_fks${sfx}.sql"
  expect_eq "FK ทั้งสอง validated" "select count(*) from pg_constraint where conname in ('jobs_branch_fk','job_counters_branch_fk') and convalidated and connamespace='$S'::regnamespace" "2"
  file_ok "set not null" "$man/auprom_v2_3_set_not_null${sfx}.sql"
  expect_fail "jobs ไม่มี branch_id ถูกปฏิเสธหลัง not null" "insert into $S.jobs(shop_id,legacy_id,vehicle_legacy_id,job_no,legacy) values ('$S1','jn','v1','N-1','{}')" "null value in column \"branch_id\""
  # ตัวนับ: ก่อนสลับ สองสาขาเดือนเดียวกันไม่ได้ หลังสลับได้
  expect_fail "ก่อนสลับ: ตัวนับสองสาขา legacy_id เดียวกันชน unique เดิม" "insert into $S.job_counters(shop_id,legacy_id,last_number,branch_id) values ('$S1','OP-2612-',1,'$B_2')" "job_counters_shop_id_legacy_id_key"
  file_ok "swap counter unique" "$man/auprom_v2_4_swap_counter_unique${sfx}.sql"
  expect_ok "หลังสลับ: สองสาขาเดือนเดียวกันมีตัวนับของตัวเอง" "insert into $S.job_counters(shop_id,legacy_id,last_number,branch_id) values ('$S1','OP-2612-',1,'$B_2')"
  expect_fail "หลังสลับ: สาขาเดียวกัน legacy_id ซ้ำถูกปฏิเสธ" "insert into $S.job_counters(shop_id,legacy_id,last_number,branch_id) values ('$S1','OP-2612-',9,'$B_2')" "job_counters_branch_uniq"
  # เลขงานต่อสาขา
  expect_ok "เลขงานเดียวกันคนละสาขาผ่าน" "insert into $S.jobs(shop_id,legacy_id,vehicle_legacy_id,job_no,legacy,branch_id) values ('$S1','jb1','v1','A-001','{}','$B_2')"
  expect_fail "เลขงานซ้ำในสาขาเดียวกันถูกปฏิเสธ" "insert into $S.jobs(shop_id,legacy_id,vehicle_legacy_id,job_no,legacy,branch_id) values ('$S1','jb2','v1','A-001','{}','$B_2')" "jobs_no_per_branch"
  expect_ok "เลขงานซ้ำที่ติด duplicate_flag ถูกยกเว้น" "insert into $S.jobs(shop_id,legacy_id,vehicle_legacy_id,job_no,legacy,branch_id,duplicate_flag) values ('$S1','jb3','v1','A-001','{}','$B_2',true)"
  expect_fail "งานใช้สาขาของอีกร้านไม่ได้" "insert into $S.jobs(shop_id,legacy_id,vehicle_legacy_id,job_no,legacy,branch_id) select '$S1','jb4','v1','Q-1','{}',branch_id from $S.branches where shop_id='$S2'" "jobs_branch_fk"
  expect_fail "สาขา default ซ้ำในร้านเดียวกันถูกปฏิเสธ" "insert into $S.branches(shop_id,code,is_default) values ('$S1','B3',true)" "one_default"
  expect_fail "สาขา default ต้อง active" "update $S.branches set active=false where branch_id='$B_HQ'" "branches_default_active"
  # users
  expect_fail "อีเมลตัวพิมพ์ใหญ่ถูกปฏิเสธ" "insert into $S.app_users(auth_subject,email) values ('u1','A@x.com')" "app_users_email_lower"
  expect_ok "อีเมลตัวพิมพ์เล็กผ่าน" "insert into $S.app_users(auth_subject,email) values ('u1','a@x.com')"
  expect_fail "อีเมลซ้ำ (คนละ subject) ถูกปฏิเสธ" "insert into $S.app_users(auth_subject,email) values ('u2','a@x.com')" "app_users_email_uniq"
  expect_fail "membership ซ้ำ (สาขาว่าง) ถูกปฏิเสธ" "insert into $S.memberships(shop_id,user_id,role) select '$S1',user_id,'owner' from $S.app_users; insert into $S.memberships(shop_id,user_id,role) select '$S1',user_id,'owner' from $S.app_users" "memberships_uniq"
  expect_fail "membership role ไม่รู้จักถูกปฏิเสธ" "insert into $S.memberships(shop_id,user_id,role) select '$S1',user_id,'boss' from $S.app_users" "memberships_role_check"
  # claims / payments
  q -c "insert into $S.claims(claim_id,shop_id,legacy_id,job_legacy_id,legacy) values ('cccccccc-0000-0000-0000-000000000001','$S1','c1','j1','{}'),('cccccccc-0000-0000-0000-000000000002','$S1','c2','j2','{}')" >/dev/null 2>&1 || bad "เตรียม claims" ""
  expect_fail "ยอดเคลมติดลบถูกปฏิเสธ" "update $S.claims set quoted_price=-1 where legacy_id='c1'" "quoted_price_check"
  expect_fail "payment amount = 0 ถูกปฏิเสธ" "insert into $S.payments(shop_id,amount) values ('$S1',0)" "payments_amount_check"
  expect_fail "payment amount ติดลบถูกปฏิเสธ" "insert into $S.payments(shop_id,amount) values ('$S1',-5)" "payments_amount_check"
  expect_fail "refund แต่ direction=in ถูกปฏิเสธ" "insert into $S.payments(shop_id,amount,kind,direction) values ('$S1',10,'refund','in')" "payments_direction_kind"
  expect_ok "refund direction=out ผ่าน" "insert into $S.payments(shop_id,amount,kind,direction) values ('$S1',10,'refund','out')"
  expect_ok "payment ผูก claim ของงานเดียวกันผ่าน" "insert into $S.payments(shop_id,amount,job_legacy_id,claim_id) values ('$S1',10,'j1','cccccccc-0000-0000-0000-000000000001')"
  expect_fail "payment ผูก claim ของงานอื่นถูกปฏิเสธ" "insert into $S.payments(shop_id,amount,job_legacy_id,claim_id) values ('$S1',10,'j1','cccccccc-0000-0000-0000-000000000002')" "payments_shop_id_claim_id_job_legacy_id_fkey"
  expect_fail "payment มี claim แต่ไม่มี job ถูกปฏิเสธ" "insert into $S.payments(shop_id,amount,claim_id) values ('$S1',10,'cccccccc-0000-0000-0000-000000000001')" "payments_claim_needs_job"
  q -c "insert into $S.claim_lines(shop_id,claim_id,legacy_id,kind) values ('$S1','cccccccc-0000-0000-0000-000000000001','l1','labor')" >/dev/null 2>&1 || bad "เตรียม claim_lines" ""
  expect_fail "discount_pct เกิน 100 ถูกปฏิเสธ" "update $S.claim_lines set discount_pct=150" "discount_pct_check"
  expect_fail "qty ติดลบใน claim_lines ถูกปฏิเสธ" "update $S.claim_lines set qty=-1" "qty_check"
  expect_fail "cash_closings opening ติดลบถูกปฏิเสธ" "insert into $S.cash_closings(shop_id,branch_id,day,opening_amount) values ('$S1','$B_HQ',current_date,-1)" "opening_amount_check"
  # stock
  q -c "insert into $S.stock_items(item_id,shop_id,branch_id,legacy_id) values ('dddddddd-0000-0000-0000-000000000001','$S1','$B_HQ','i1')" >/dev/null 2>&1 || bad "เตรียม stock_items" ""
  expect_ok "stock move สาขาตรงกับสินค้าผ่าน" "insert into $S.stock_moves(shop_id,branch_id,item_id,kind,qty) values ('$S1','$B_HQ','dddddddd-0000-0000-0000-000000000001','in',5)"
  expect_fail "stock move ข้ามสาขาถูกปฏิเสธ" "insert into $S.stock_moves(shop_id,branch_id,item_id,kind,qty) values ('$S1','$B_2','dddddddd-0000-0000-0000-000000000001','in',5)" "stock_moves_shop_id_branch_id_item_id_fkey"
  expect_fail "stock out qty ติดลบถูกปฏิเสธ" "insert into $S.stock_moves(shop_id,branch_id,item_id,kind,qty) values ('$S1','$B_HQ','dddddddd-0000-0000-0000-000000000001','out',-5)" "stock_moves_qty"
  expect_fail "stock in qty = 0 ถูกปฏิเสธ" "insert into $S.stock_moves(shop_id,branch_id,item_id,kind,qty) values ('$S1','$B_HQ','dddddddd-0000-0000-0000-000000000001','in',0)" "stock_moves_qty"
  expect_ok "adjust qty = 0 ผ่าน (ยอดคงเหลือใหม่ 0)" "insert into $S.stock_moves(shop_id,branch_id,item_id,kind,qty) values ('$S1','$B_HQ','dddddddd-0000-0000-0000-000000000001','adjust',0)"
  # trigger
  expect_eq "version เริ่มที่ 1" "select version from $S.branches where branch_id='$B_2'" "1"
  q -c "select pg_sleep(0.01); update $S.branches set name='renamed' where branch_id='$B_2'" >/dev/null
  expect_eq "version เพิ่มเป็น 2 และ updated_at เปลี่ยนหลัง update" "select version||'/'||(updated_at > created_at) from $S.branches where branch_id='$B_2'" "2/true"
  q -c "update $S.branches set name='renamed' where branch_id='$B_2'" >/dev/null
  expect_eq "update ที่ไม่เปลี่ยนค่าไม่เพิ่ม version" "select version from $S.branches where branch_id='$B_2'" "2"
  expect_eq "ทุกตารางใหม่มี trigger touch_row (10)" "select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='$S'::regnamespace and t.tgname='touch_row' and not t.tgisinternal" "10"
  # สิทธิ์
  expect_eq "ทุกตารางใหม่เปิด RLS + force (10)" "select count(*) from pg_class c where c.relnamespace='$S'::regnamespace and c.relname in ('shop_plans','branches','app_users','memberships','claims','claim_lines','payments','cash_closings','stock_items','stock_moves') and c.relrowsecurity and c.relforcerowsecurity" "10"
  expect_fail "anon อ่านไม่ได้" "set role anon; select count(*) from $S.branches" "permission denied"
  expect_fail "authenticated อ่านไม่ได้" "set role authenticated; select count(*) from $S.branches" "permission denied"
  expect_fail "anon เขียนไม่ได้" "set role anon; insert into $S.branches(shop_id,code) values ('$S1','zz')" "permission denied"
  expect_fail "anon เรียกฟังก์ชัน touch_row ไม่ได้" "set role anon; select $S.touch_row()" "permission denied"
  expect_ok "service_role อ่าน/เขียนได้" "set role service_role; select count(*) from $S.branches; update $S.branches set name='svc' where branch_id='$B_2'"
  # index: FK ทุกตัวของ v2 ต้องมี index (รวม partial) ที่คอลัมน์แรกเป็นหนึ่งในคอลัมน์ของ FK
  nofk="$(q -tAc "select string_agg(c.conname, ',') from pg_constraint c
     where c.connamespace='$S'::regnamespace and c.contype='f'
       and (c.conname in ('jobs_branch_fk','job_counters_branch_fk') or c.conrelid::regclass::text ~ '\\.(shop_plans|branches|app_users|memberships|claims|claim_lines|payments|cash_closings|stock_items|stock_moves)\$')
       and not exists (select 1 from pg_index i where i.indrelid=c.conrelid and i.indkey[0] = any(c.conkey))" 2>&1)"
  if [ -z "$nofk" ]; then ok "FK ทุกตัวของ v2 มี index นำหน้า"; else bad "FK ไม่มี index: $nofk" ""; fi

  echo "== 4) rollback ($S)"
  file_fail "rollback หยุดเมื่อมีข้อมูลและยังไม่ยืนยัน" "$rb/20261204090000_auprom_v2${sfx}.sql" "rollback หยุด"
  expect_eq "rollback ที่ถูกปฏิเสธไม่ลบอะไร" "select count(*) from $S.branches" "$(q -tAc "select count(*) from $S.branches")"
  sed "s/'no', true/'yes', true/" "$rb/20261204090000_auprom_v2${sfx}.sql" > "$tmp/rb_yes_$S.sql"
  file_fail "rollback ที่ยืนยันแล้ว แต่ตัวนับหลายสาขา legacy_id ซ้ำ → คืน unique เดิมไม่ได้ ต้องย้อนทั้งหมด" "$tmp/rb_yes_$S.sql" "job_counters_shop_id_legacy_id_key"
  expect_eq "rollback ที่ล้มเหลวย้อนทั้ง transaction (ตาราง branches ยังอยู่)" "select to_regclass('$S.branches') is not null" "t"
  q -c "delete from $S.job_counters where branch_id='$B_2'" >/dev/null
  file_ok "rollback (ยืนยันแล้ว)" "$tmp/rb_yes_$S.sql"
  file_ok "rollback ซ้ำ" "$tmp/rb_yes_$S.sql"
  file_ok "rollback ซ้ำ (ไฟล์ต้นฉบับ ไม่มีข้อมูลแล้ว ไม่ต้องยืนยัน)" "$rb/20261204090000_auprom_v2${sfx}.sql"
  if diff "$tmp/base_$S.txt" <(norm_dump "$S") >/dev/null; then ok "schema หลัง rollback เหมือนก่อนทำ v2 ทุกบรรทัด"; else bad "schema หลัง rollback ต่างจาก base" "$(diff "$tmp/base_$S.txt" <(norm_dump "$S") | head -10)"; fi
  expect_eq "ข้อมูลเดิมยังอยู่ครบหลัง rollback (jobs 5 แถว)" "select count(*) from $S.jobs" "5"
  file_fail "v2 หลัง rollback ปฏิเสธ ถ้าเลขงานของคนละสาขาซ้ำกัน (สาขาหายไปแล้ว)" "$mig/20261204090000_auprom_v2${sfx}.sql" "เลขงานซ้ำ"
  q -c "delete from $S.jobs where legacy_id in ('jb1','jb3')" >/dev/null
  file_ok "v2 อีกรอบหลัง rollback" "$mig/20261204090000_auprom_v2${sfx}.sql"
  file_ok "v2 ซ้ำอีกรอบ" "$mig/20261204090000_auprom_v2${sfx}.sql"
done

echo "== 5) ร่าง RLS สำหรับฐานจริง (docs/proposed) ลองบนฐานจำลองที่มี 3 ตาราง (ปรับจำนวนที่คาดเป็น 3)"
psqlq -d postgres -c "create database t3" >/dev/null
psqlq -d postgres -c "create role auprom_dev_runtime nologin" >/dev/null
psqlq -d t3 -c "create schema auprom_dev; create table auprom_dev.a(id int); create table auprom_dev.b(id int); create table auprom_dev.c(id int);
  grant usage on schema auprom_dev to auprom_dev_runtime; grant select,insert,update,delete on all tables in schema auprom_dev to auprom_dev_runtime; insert into auprom_dev.a values (1);" >/dev/null
sed 's/n <> 48/n <> 3/' "$root/docs/proposed/live-auprom-dev-rls.sql" > "$tmp/rls3.sql"
out="$(psqlq -d t3 -f "$tmp/rls3.sql" 2>&1)" && ok "ร่าง RLS รันผ่าน (3 ตารางจำลอง)" || bad "ร่าง RLS" "$out"
out="$(psqlq -d t3 -f "$tmp/rls3.sql" 2>&1)" && ok "ร่าง RLS รันซ้ำได้" || bad "ร่าง RLS ซ้ำ" "$out"
out="$(psqlq -d t3 -tAc "set role auprom_dev_runtime; select count(*) from auprom_dev.a; insert into auprom_dev.a values (2); select count(*) from auprom_dev.a" 2>&1 | tail -1)"; [ "$out" = 2 ] && ok "role ของแอป (auprom_dev_runtime) ยังอ่าน/เขียนได้หลังเปิด RLS" || bad "runtime role" "$out"
out="$(psqlq -d t3 -c "set role anon; select count(*) from auprom_dev.a" 2>&1)" && bad "anon" "ควรถูกปฏิเสธ" || ok "anon ถูกปฏิเสธ"
n="$(psqlq -d t3 -tAc "select count(*) from pg_class where relnamespace='auprom_dev'::regnamespace and relkind='r' and relrowsecurity")"; [ "$n" = 3 ] && ok "RLS เปิดครบ 3 ตาราง" || bad "RLS count" "$n"
psqlq -d t3 -c "create table auprom_dev.d(id int)" >/dev/null
out="$(psqlq -d t3 -f "$tmp/rls3.sql" 2>&1)" && bad "guard จำนวนตาราง" "ควรหยุดเมื่อจำนวนตารางไม่ตรง" || { grep -q "คาด 48" <<<"$out" && ok "guard หยุดเมื่อจำนวนตารางเปลี่ยน" || bad "guard จำนวนตาราง" "$out"; }

echo
echo "สรุป: ผ่าน $pass  ไม่ผ่าน $fail"
[ "$fail" = 0 ]
