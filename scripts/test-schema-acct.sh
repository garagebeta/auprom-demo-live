#!/usr/bin/env bash
# ทดสอบส่วนบัญชีของ schema หลายอู่ (acct_* / app_acct_*) บน Postgres ชั่วคราวในเครื่อง — ไม่ต่อฐานข้อมูลจริงใด ๆ
# ใช้: scripts/test-schema-acct.sh (ตั้ง PGBIN ถ้า initdb/pg_ctl/psql ไม่อยู่ใน PATH)
# ครอบคลุม: ตั้งค่าภาษี (เฉพาะเจ้าของ) → อู่ไม่จด VAT ออกใบกำกับไม่ได้ → VAT/การปัดเศษ (ชุดเดียวกับเทสต์ TS)
#           → เลขเอกสารต่อเนื่อง (ต่อประเภท/งวด, พร้อมกันหลายคำขอ, ธุรกรรมล้มไม่เสียเลข) → แก้/ลบเอกสารไม่ได้ ยกเลิกได้
#           → รับชำระ (บางส่วน, WHT 3% จากฐานก่อน VAT, มัดจำ) → ใบลด/เพิ่มหนี้ → ลูกหนี้ตามอายุ → ภาษีซื้อ
#           → ลายเซ็น + แก้เนื้อหาแล้วต้องเซ็นใหม่ → RLS แยกอู่/บทบาท → ลบอู่ (cascade) ได้
set -uo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
mig="$root/supabase/migrations"
S=auprom_mt_dev

if [ -z "${PGBIN:-}" ]; then
  if command -v initdb >/dev/null 2>&1; then PGBIN="$(dirname "$(command -v initdb)")"
  else for d in /usr/lib/postgresql/*/bin /workspace/*/pgsql/*/bin; do [ -x "$d/initdb" ] && PGBIN="$d"; done; fi
fi
for b in initdb pg_ctl psql; do
  [ -x "${PGBIN:-/nonexistent}/$b" ] || { echo "ไม่พบ $b (ตั้ง PGBIN)"; exit 2; }
done

tmp="$(mktemp -d)"; sock="$tmp/sock"; mkdir -p "$sock"
port=$((57000 + RANDOM % 900))
cleanup() { "$PGBIN/pg_ctl" -D "$tmp/data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
"$PGBIN/initdb" -D "$tmp/data" -U postgres --auth=trust >/dev/null
"$PGBIN/pg_ctl" -D "$tmp/data" -o "-p $port -k $sock -c listen_addresses='' -c max_connections=60" -l "$tmp/pg.log" start -w >/dev/null || { cat "$tmp/pg.log"; exit 2; }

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
val() { q -tAc "$1"; }
expect_str() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "ได้ '$2' คาดว่า '$3'"; fi; }
# as_sql <auth-sub> <garage-id> <sql> — จำลองผู้ใช้ที่ล็อกอิน + อู่ที่เลือก ; TODAY=YYYY-MM-DD จำลองวันที่ออกเอกสาร (เฉพาะ superuser ทดสอบ)
as_sql() {
  printf "set role authenticated; set request.jwt.claims = '{\"sub\":\"%s\",\"role\":\"authenticated\"}'; set app.garage_id = '%s'; set %s.acct_today = '%s'; %s" "$1" "$2" "$S" "${TODAY:-}" "$3"
}
asv() { q -tA -c "$(as_sql "$1" "$2" "$3")" 2>&1 | tail -1; }

echo "== 1) ติดตั้ง"
if out="$(q -f "$mig/20261205090000_auprom_mt_dev.sql" 2>&1)"; then ok "migration ติดตั้งได้"; else bad "migration ติดตั้งได้" "$out"; exit 1; fi
if out="$(q -f "$mig/20261205090000_auprom_mt_dev.sql" 2>&1)"; then ok "migration รันซ้ำได้"; else bad "migration รันซ้ำได้" "$out"; fi
expect_eq "ตารางบัญชี 10 ตาราง เปิด RLS ครบ" "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='$S' and c.relname like 'acct\_%' and c.relkind='r' and c.relrowsecurity" "10"
expect_eq "ตารางบัญชีมี policy ครบ 4 คำสั่ง และเขียนตรงเป็น false" "select count(*) from pg_policies where schemaname='$S' and tablename like 'acct\_%' and cmd <> 'SELECT' and coalesce(qual, with_check) = 'false'" "30"
expect_eq "role authenticated เขียนตารางบัญชีตรงไม่ได้ (ไม่มีสิทธิ์ insert/update/delete)" "select bool_or(has_table_privilege('authenticated', '$S.'||t, p)) from unnest(array['acct_documents','acct_payments','acct_settings','acct_signatures','acct_counters','acct_purchases','acct_parties','acct_deposit_tax']) t, unnest(array['insert','update','delete']) p" "f"

OA=00000000-0000-4000-8000-000000000001; ADV=00000000-0000-4000-8000-000000000002; MECH=00000000-0000-4000-8000-000000000003
VIEW=00000000-0000-4000-8000-000000000004; OB=00000000-0000-4000-8000-000000000005; QCI=00000000-0000-4000-8000-000000000006
PADM=00000000-0000-4000-8000-0000000000aa
q -c "
  select $S.ensure_app_user('$OA', 'oa@example.test'); select $S.ensure_app_user('$ADV', 'adv@example.test');
  select $S.ensure_app_user('$MECH', 'mech@example.test'); select $S.ensure_app_user('$VIEW', 'view@example.test');
  select $S.ensure_app_user('$OB', 'ob@example.test'); select $S.ensure_app_user('$QCI', 'qci@example.test');
  select $S.ensure_app_user('$PADM', 'padm@example.test'); select $S.grant_platform_admin('padm@example.test', 'ทดสอบ');
  insert into $S.garages (garage_id, slug, name, address, phone) values
    ('aaaaaaaa-0000-4000-8000-000000000001', 'garage-a', 'อู่ เอ', 'ที่อยู่ย่อ A', '000-000-0001'),
    ('bbbbbbbb-0000-4000-8000-000000000001', 'garage-b', 'อู่ บี', '', ''),
    ('cccccccc-0000-4000-8000-000000000001', 'garage-c', 'อู่ ซี (ลบทิ้ง)', '', '');
  insert into $S.branches (garage_id, branch_id, code, name, is_main) values
    ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000b1', 'HQ', 'สำนักงานใหญ่', true),
    ('bbbbbbbb-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-0000000000b1', 'HQ', 'สำนักงานใหญ่', true),
    ('cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000b1', 'HQ', 'สำนักงานใหญ่', true);
  insert into $S.memberships (garage_id, user_id, role) select 'aaaaaaaa-0000-4000-8000-000000000001', user_id, 'owner' from $S.app_users where email='oa@example.test';
  insert into $S.memberships (garage_id, user_id, role) select 'aaaaaaaa-0000-4000-8000-000000000001', user_id, 'advisor' from $S.app_users where email='adv@example.test';
  insert into $S.memberships (garage_id, user_id, role) select 'aaaaaaaa-0000-4000-8000-000000000001', user_id, 'mechanic' from $S.app_users where email='mech@example.test';
  insert into $S.memberships (garage_id, user_id, role) select 'aaaaaaaa-0000-4000-8000-000000000001', user_id, 'viewer' from $S.app_users where email='view@example.test';
  insert into $S.memberships (garage_id, user_id, role) select 'aaaaaaaa-0000-4000-8000-000000000001', user_id, 'qc_inspector' from $S.app_users where email='qci@example.test';
  insert into $S.memberships (garage_id, user_id, role) select 'bbbbbbbb-0000-4000-8000-000000000001', user_id, 'owner' from $S.app_users where email='ob@example.test';
  insert into $S.memberships (garage_id, user_id, role) select 'cccccccc-0000-4000-8000-000000000001', user_id, 'owner' from $S.app_users where email='oa@example.test';
  insert into $S.customers (garage_id, customer_id, legacy_id, name, phone) values ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'cust-1', 'ลูกค้า ทดสอบ', '000-000-1111');
  insert into $S.vehicles (garage_id, vehicle_id, customer_id, plate, brand, model, vin) values ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'กข 1234', 'Mercedes-Benz', 'C200', 'WDD0000000TEST001');
  insert into $S.jobs (garage_id, branch_id, job_id, legacy_id, job_no, customer_id, vehicle_id, plate, mileage) values
    ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000b1', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'job-1', 'OP-2612-001',
     'aaaaaaaa-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'กข 1234', '45210'),
    ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000b1', 'aaaaaaaa-0000-4000-8000-0000000000e2', 'job-2', 'OP-2612-002',
     'aaaaaaaa-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'กข 1234', '45300'),
    ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000b1', 'aaaaaaaa-0000-4000-8000-0000000000e3', 'job-3', 'OP-2612-003',
     'aaaaaaaa-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'กข 1234', '45400'),
    ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000b1', 'aaaaaaaa-0000-4000-8000-0000000000e4', 'job-4', 'OP-2612-004',
     'aaaaaaaa-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'กข 1234', '45500');
  insert into $S.job_damages (garage_id, branch_id, job_id, area, description) values ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000b1', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'กันชนหน้า', 'บุบ');
" >/dev/null || { echo "เตรียมข้อมูลไม่สำเร็จ"; exit 1; }
GA=aaaaaaaa-0000-4000-8000-000000000001; GB=bbbbbbbb-0000-4000-8000-000000000001; GC=cccccccc-0000-4000-8000-000000000001
export TODAY=2026-12-11

echo "== 2) ตั้งค่าภาษี (เฉพาะเจ้าของ)"
expect_fail "ที่ปรึกษาแก้ตั้งค่าภาษีไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_set_settings('{\"legalName\":\"x\"}')")" "เฉพาะเจ้าของอู่"
expect_fail "ช่างอ่านตั้งค่าบัญชีไม่ได้" "$(as_sql $MECH $GA "select $S.app_acct_settings()")" "ไม่มีสิทธิ์ใช้งานบัญชี"
expect_fail "ผู้ตรวจ QC อ่านข้อมูลเงินไม่ได้" "$(as_sql $QCI $GA "select $S.app_acct_documents()")" "ไม่มีสิทธิ์ใช้งานบัญชี"
expect_fail "เลขผู้เสียภาษีหลักตรวจสอบผิดถูกปฏิเสธ" "$(as_sql $OA $GA "select $S.app_acct_set_settings('{\"taxId\":\"0105558096349\"}')")" "ไม่ถูกต้อง"
expect_fail "จด VAT แต่ไม่มีชื่อ/ที่อยู่/เลขภาษี ถูกปฏิเสธ" "$(as_sql $OA $GA "select $S.app_acct_set_settings('{\"vatRegistered\":true}')")" "ต้องใส่ชื่อตามทะเบียน"
expect_fail "พร้อมเพย์ผิดรูปแบบถูกปฏิเสธ" "$(as_sql $OA $GA "select $S.app_acct_set_settings('{\"promptpayId\":\"12345\"}')")" "พร้อมเพย์"
expect_eq "เจ้าของตั้งค่า (ไม่จด VAT) ได้ และค่าเริ่มต้น WHT = 3%" "$(as_sql $OA $GA "select (s->>'vatRegistered') || ',' || (s->>'whtDefaultRate') || ',' || (s->>'canEdit') from (select $S.app_acct_set_settings('{\"legalName\":\"บริษัท อู่เอ จำกัด\",\"address\":\"1 ถนนทดสอบ กรุงเทพฯ\",\"taxId\":\"0105558096348\",\"promptpayId\":\"0000000000\"}') s) x")" "false,3.00,true"
expect_eq "ผู้ชม (viewer) อ่านตั้งค่าได้แต่แก้ไม่ได้" "$(as_sql $VIEW $GA "select (s->>'canEdit') || ',' || (s->>'canIssue') from (select $S.app_acct_settings() s) x")" "false,false"

echo "== 3) อู่ไม่จด VAT"
L1='[{"kind":"labor","name":"ค่าแรง","qty":1,"unitPrice":1000}]'
expect_fail "อู่ไม่จด VAT ออกใบกำกับภาษีเต็มรูปไม่ได้ (เซิร์ฟเวอร์ปฏิเสธ)" "$(as_sql $OA $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"buyer\":{\"name\":\"ก\",\"address\":\"ข\"},\"lines\":$L1}')")" "ไม่ได้จดทะเบียนภาษีมูลค่าเพิ่ม"
expect_fail "อู่ไม่จด VAT ออกใบกำกับอย่างย่อไม่ได้" "$(as_sql $OA $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice_abb\",\"lines\":$L1}')")" "ไม่ได้จดทะเบียนภาษีมูลค่าเพิ่ม"
expect_fail "อู่ไม่จด VAT บันทึกภาษีซื้อไม่ได้" "$(as_sql $OA $GA "select $S.app_acct_add_purchase('{\"supplierName\":\"ร้าน\",\"invoiceNo\":\"1\",\"invoiceDate\":\"2026-12-01\",\"base\":100,\"vat\":7}')")" "ไม่ได้จด VAT"
expect_eq "อู่ไม่จด VAT ออกใบแจ้งหนี้ได้ VAT = 0 เลข IV2612-0001" "$(as_sql $OA $GA "select (d->>'docNo') || ',' || (d->>'vat') || ',' || (d->>'total') from (select $S.app_acct_issue('{\"docType\":\"invoice\",\"buyer\":{\"name\":\"ลูกค้า\"},\"lines\":$L1}') d) x")" "IV2612-0001,0.00,1000.00"

echo "== 4) VAT และการปัดเศษ (ชุดเดียวกับ src/lib/acct/vat-cases.json)"
cases="$(cat "$root/src/lib/acct/vat-cases.json")"
n="$(python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))))' "$root/src/lib/acct/vat-cases.json")"
for i in $(seq 0 $((n-1))); do
  got="$(q -tA -v c="$cases" -v i="$i" <<<"select (r->>'sumLabor')::numeric::text || '|' || (r->>'sumParts')::numeric || '|' || (r->>'sumOther')::numeric || '|' || (r->>'base')::numeric || '|' || (r->>'vat')::numeric || '|' || (r->>'total')::numeric
     from (select $S._acct_totals(c->'lines', (c->>'discount')::numeric, (c->>'vat')::boolean, (c->>'rate')::numeric, (c->>'incl')::boolean) r
           from (select (:'c'::jsonb) -> (:'i')::int c) z) y" 2>&1)"
  want="$(q -tA -v c="$cases" -v i="$i" <<<"select (e->>'sumLabor')::numeric(14,2)::text || '|' || (e->>'sumParts')::numeric(14,2) || '|' || (e->>'sumOther')::numeric(14,2) || '|' || (e->>'base')::numeric(14,2) || '|' || (e->>'vat')::numeric(14,2) || '|' || (e->>'total')::numeric(14,2) from (select (:'c'::jsonb) -> (:'i')::int -> 'expect' e) z")"
  name="$(q -tA -v c="$cases" -v i="$i" <<<"select (:'c'::jsonb) -> (:'i')::int ->> 'name'")"
  gotn="$(q -tA -v g="$got" <<<"select string_agg(x::numeric(14,2)::text, '|' order by o) from unnest(string_to_array(:'g', '|')) with ordinality as t(x, o)" 2>&1)"
  if [ "$gotn" = "$want" ]; then ok "VAT: $name ($want)"; else bad "VAT: $name" "ได้ $got คาดว่า $want"; fi
done

echo "== 5) จด VAT แล้ว: ใบกำกับภาษีเต็มรูป (มาตรา 86/4)"
SET_VAT="{\"legalName\":\"บริษัท อู่เอ จำกัด\",\"address\":\"1 ถนนทดสอบ กรุงเทพฯ\",\"taxId\":\"0105558096348\",\"vatRegistered\":true,\"vatRate\":7,\"pricesIncludeVat\":false,\"promptpayId\":\"0000000000\",\"warrantyText\":\"รับประกันงานซ่อม 6 เดือน หรือ 10,000 กม.\"}"
expect_eq "เจ้าของเปิด VAT 7% (ราคาไม่รวม VAT)" "$(as_sql $OA $GA "select (s->>'vatRegistered') from (select $S.app_acct_set_settings('$SET_VAT') s) x")" "true"
expect_fail "ใบกำกับเต็มรูปไม่มีที่อยู่ผู้ซื้อถูกปฏิเสธ" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"buyer\":{\"name\":\"บริษัท ลูกค้า\"},\"lines\":$L1}')")" "86/4"
expect_fail "เลขผู้เสียภาษีผู้ซื้อผิดถูกปฏิเสธ" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"buyer\":{\"name\":\"บ\",\"address\":\"ท\",\"taxId\":\"1234567890123\"},\"lines\":$L1}')")" "ไม่ถูกต้อง"
expect_fail "ช่างออกเอกสารไม่ได้" "$(as_sql $MECH $GA "select $S.app_acct_issue('{\"docType\":\"invoice\",\"buyer\":{\"name\":\"x\"},\"lines\":$L1}')")" "ไม่มีสิทธิ์"
expect_fail "ผู้ชมออกเอกสารไม่ได้" "$(as_sql $VIEW $GA "select $S.app_acct_issue('{\"docType\":\"invoice\",\"buyer\":{\"name\":\"x\"},\"lines\":$L1}')")" "ไม่มีสิทธิ์"
PARTY="$(asv $ADV $GA "select $S.app_acct_save_party('{\"kind\":\"company\",\"ref\":\"cust-1\",\"name\":\"บริษัท ลูกค้า จำกัด\",\"taxId\":\"0107537000017\",\"branchKind\":\"branch\",\"branchNo\":\"00002\",\"address\":\"9 ถนนลูกค้า\",\"creditDays\":30}') ->> 'partyId'")"
[[ "$PARTY" =~ ^[0-9a-f-]{36}$ ]] && ok "บันทึกข้อมูลภาษีลูกค้านิติบุคคล (สาขา 00002)" || bad "save party" "$PARTY"
INS="$(asv $ADV $GA "select $S.app_acct_save_party('{\"kind\":\"insurer\",\"name\":\"ประกันภัย ทดสอบ\",\"taxId\":\"0994000158963\",\"address\":\"99 ถนนประกัน\",\"requiredDocs\":[\"ใบเคลม\",\"สำเนาทะเบียนรถ\",\"รูปก่อน-หลังซ่อม\"]}') ->> 'partyId'")"
[[ "$INS" =~ ^[0-9a-f-]{36}$ ]] && ok "บันทึกบริษัทประกัน + รายการเอกสารที่ต้องใช้" || bad "save insurer" "$INS"
expect_eq "รายการเอกสารที่บริษัทประกันต้องใช้ถูกเก็บครบ" "$(as_sql $VIEW $GA "select jsonb_array_length(p->'requiredDocs') from jsonb_array_elements($S.app_acct_parties()) p where p->>'kind'='insurer'")" "3"
LINES='[{"kind":"labor","name":"ค่าแรงเคาะพ่นสี","qty":1,"unitPrice":1000},{"kind":"part","name":"กันชนหน้า","qty":2,"unitPrice":250.25}]'
TX="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"partyId\":\"$PARTY\",\"jobRef\":\"job-1\",\"lines\":$LINES}')")"
expect_str "ใบกำกับภาษีเต็มรูป: เลข TX2612-0001 ฐาน 1500.50 VAT 105.04 รวม 1605.54" "$(q -tA -v d="$TX" <<<"select (:'d'::jsonb->>'docNo') || ',' || (:'d'::jsonb->>'base') || ',' || (:'d'::jsonb->>'vat') || ',' || (:'d'::jsonb->>'total')")" "TX2612-0001,1500.50,105.04,1605.54"
expect_str "ใบกำกับภาษีมีข้อมูลผู้ขาย/ผู้ซื้อครบ (ชื่อ ที่อยู่ เลขภาษี สาขา)" "$(q -tA -v d="$TX" <<<"select concat_ws('|', :'d'::jsonb->'seller'->>'taxId', :'d'::jsonb->'seller'->>'branchKind', :'d'::jsonb->'buyer'->>'taxId', :'d'::jsonb->'buyer'->>'branchNo', :'d'::jsonb->'buyer'->>'address')")" "0105558096348|hq|0107537000017|00002|9 ถนนลูกค้า"
expect_str "สำเนาข้อมูลรถจากใบงาน (ทะเบียน เลขตัวถัง เลขไมล์)" "$(q -tA -v d="$TX" <<<"select concat_ws('|', :'d'::jsonb->'vehicle'->>'plate', :'d'::jsonb->'vehicle'->>'vin', :'d'::jsonb->'vehicle'->>'mileage', :'d'::jsonb->>'jobNo')")" "กข 1234|WDD0000000TEST001|45210|OP-2612-001"
expect_str "แยกค่าแรง/ค่าอะไหล่" "$(q -tA -v d="$TX" <<<"select (:'d'::jsonb->>'sumLabor') || ',' || (:'d'::jsonb->>'sumParts')")" "1000.00,500.50"
expect_str "เครดิต 30 วันของลูกค้า → วันครบกำหนด" "$(q -tA -v d="$TX" <<<"select :'d'::jsonb->>'dueDate'")" "2027-01-10"
TXID="$(q -tA -v d="$TX" <<<"select :'d'::jsonb->>'docId'")"
expect_str "ใบเสร็จงานซ่อมได้ข้อความรับประกันจากตั้งค่าอู่ (สคบ.)" "$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"receipt\",\"refDocId\":\"$TXID\",\"lines\":$LINES}') ->> 'warranty'")" "รับประกันงานซ่อม 6 เดือน หรือ 10,000 กม."

echo "== 6) แก้/ลบเอกสารไม่ได้ ยกเลิกได้"
expect_fail "superuser แก้ยอดเอกสารที่ออกแล้วไม่ได้ (trigger)" "update $S.acct_documents set total = 1, base_amount = 1, vat_amount = 0 where doc_id = '$TXID'" "แก้ไขไม่ได้"
expect_fail "superuser แก้ชื่อผู้ซื้อในเอกสารไม่ได้" "update $S.acct_documents set buyer = '{}' where doc_id = '$TXID'" "แก้ไขไม่ได้"
expect_fail "ลบเอกสารที่ออกแล้วไม่ได้" "delete from $S.acct_documents where doc_id = '$TXID'" "ลบไม่ได้"
expect_str "เจ้าของแก้ตารางตรงผ่าน RLS ไม่ได้ (0 แถว / ไม่มีสิทธิ์)" "$(q -tA -c "$(as_sql $OA $GA "update $S.acct_documents set note = 'x' where doc_id = '$TXID' returning 1")" 2>&1 | grep -c 'permission denied')" "1"
expect_fail "ยกเลิกต้องมีเหตุผล" "$(as_sql $ADV $GA "select $S.app_acct_cancel('$TXID', ' ')")" "เหตุผล"
expect_fail "ยกเลิกเอกสารที่มีเอกสารอื่นอ้างอิงไม่ได้ (ใบเสร็จ)" "$(as_sql $ADV $GA "select $S.app_acct_cancel('$TXID', 'ทดสอบ')")" "อ้างอิงเอกสารนี้"
AB="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice_abb\",\"lines\":$L1}') ->> 'docId'")"
expect_eq "ยกเลิกใบกำกับอย่างย่อ (พร้อมผู้ยกเลิก/เวลา/เหตุผล)" "$(as_sql $ADV $GA "select (d->>'status') || ',' || (d->>'cancelledByEmail') || ',' || (d->>'cancelReason') || ',' || ((d->>'cancelledAt') is not null) from (select $S.app_acct_cancel('$AB', 'ลูกค้าขอใบเต็มรูป') d) x")" "cancelled,adv@example.test,ลูกค้าขอใบเต็มรูป,true"
expect_fail "ยกเลิกซ้ำไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_cancel('$AB', 'อีกครั้ง')")" "ยกเลิกแล้ว"
expect_fail "เอกสารที่ยกเลิกแล้วแก้กลับไม่ได้" "update $S.acct_documents set status = 'issued', cancelled_at = null where doc_id = '$AB'" "ยกเลิกแล้ว"
expect_str "เลขที่ถูกยกเลิกยังอยู่ (ไม่ลบ) และใบถัดไปได้เลขต่อ" "$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice_abb\",\"lines\":$L1}') ->> 'docNo'")" "AB2612-0002"

echo "== 7) เลขเอกสารต่อเนื่อง"
expect_str "ต่างประเภทเริ่มนับใหม่ (QT2612-0001)" "$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"quotation\",\"buyer\":{\"name\":\"ลูกค้า\"},\"jobRef\":\"job-1\",\"lines\":$LINES}') ->> 'docNo'")" "QT2612-0001"
expect_str "ขึ้นเดือนใหม่เริ่ม 0001 (IV2701-0001)" "$(TODAY=2027-01-02 asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"invoice\",\"buyer\":{\"name\":\"ลูกค้า\"},\"lines\":$L1}') ->> 'docNo'")" "IV2701-0001"
expect_ok "เจ้าของตั้งรูปแบบเลข: ใบแจ้งหนี้ INV งวดรายปี พ.ศ. 5 หลัก" "$(as_sql $OA $GA "select $S.app_acct_set_settings('$SET_VAT'::jsonb || '{\"docFormats\":{\"invoice\":{\"prefix\":\"INV\",\"period\":\"year\"},\"yearStyle\":\"be\",\"width\":5}}')")"
expect_str "เลขตามรูปแบบใหม่ (INV2569-00001)" "$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"invoice\",\"buyer\":{\"name\":\"ลูกค้า\"},\"lines\":$L1}') ->> 'docNo'")" "INV2569-00001"
expect_fail "คำนำหน้าผิดรูปแบบถูกปฏิเสธ" "$(as_sql $OA $GA "select $S.app_acct_set_settings('$SET_VAT'::jsonb || '{\"docFormats\":{\"invoice\":{\"prefix\":\"ใบ แจ้ง\"}}}')")" "คำนำหน้า"
q -c "$(as_sql $OA $GA "select $S.app_acct_set_settings('$SET_VAT')")" >/dev/null
q -tA -c "$(as_sql $ADV $GA "begin; select $S.app_acct_issue('{\"docType\":\"receipt\",\"buyer\":{\"name\":\"x\"},\"lines\":$L1}'); rollback;")" >/dev/null 2>&1
expect_str "ธุรกรรมที่ถูกยกเลิก (rollback) ไม่เสียเลข: ใบเสร็จถัดไปคือ RC2612-0002" "$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"receipt\",\"buyer\":{\"name\":\"x\"},\"lines\":$L1}') ->> 'docNo'")" "RC2612-0002"
expect_fail "คำขอที่ล้มเหลว (ไม่มีรายการ) ไม่เสียเลข" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"receipt\",\"buyer\":{\"name\":\"x\"},\"lines\":[]}')")" "อย่างน้อย 1"
expect_str "…ใบถัดไปยังเป็น RC2612-0003" "$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"receipt\",\"buyer\":{\"name\":\"x\"},\"lines\":$L1}') ->> 'docNo'")" "RC2612-0003"
# ออกพร้อมกัน 8 โปรเซส × 10 ใบ
pids=()
for w in $(seq 1 8); do
  ( for k in $(seq 1 10); do q -tA -c "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"debit_note\",\"refDocId\":\"$TXID\",\"reason\":\"ค่าอะไหล่เพิ่ม $w-$k\",\"lines\":[{\"kind\":\"part\",\"name\":\"น็อต\",\"qty\":1,\"unitPrice\":1}]}')")" >/dev/null 2>>"$tmp/conc.err"; done ) &
  pids+=($!)
done
for p in "${pids[@]}"; do wait "$p"; done
expect_eq "ออกพร้อมกัน 8 คำขอ × 10 ใบ: ได้ 80 ใบ ไม่มีเลขซ้ำ เลขต่อเนื่อง 1–80 ไม่ขาด" "select count(*) || ',' || count(distinct doc_no) || ',' || min(seq) || ',' || max(seq) from $S.acct_documents where garage_id='$GA' and doc_type='debit_note'" "80,80,1,80"
[ -s "$tmp/conc.err" ] && bad "ไม่มี error ระหว่างออกพร้อมกัน" "$(head -3 "$tmp/conc.err")" || ok "ไม่มี error ระหว่างออกพร้อมกัน"

echo "== 8) รับชำระ / WHT 3% จากฐานก่อน VAT / สถานะ"
# ใบแจ้งหนี้ใหม่ (ไม่รวม VAT): 1000 + VAT 70 = 1070
IV="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"invoice\",\"partyId\":\"$INS\",\"jobRef\":\"job-1\",\"lines\":$L1}') ->> 'docId'")"
expect_str "ใบแจ้งหนี้ใหม่สถานะรอชำระ" "$(asv $VIEW $GA "select $S.app_acct_document('$IV') ->> 'payStatus'")" "unpaid"
expect_fail "ช่างบันทึกรับเงินไม่ได้" "$(as_sql $MECH $GA "select $S.app_acct_record_payment('{\"docId\":\"$IV\",\"method\":\"cash\",\"settleAmount\":100}')")" "ไม่มีสิทธิ์"
expect_fail "รับชำระต้องเลือกวิธีชำระ" "$(as_sql $ADV $GA "select $S.app_acct_record_payment('{\"docId\":\"$IV\",\"settleAmount\":100}')")" "วิธีชำระ"
P1="$(asv $ADV $GA "select $S.app_acct_record_payment('{\"docId\":\"$IV\",\"method\":\"transfer\",\"settleAmount\":535,\"withWht\":true,\"whtCertNo\":\"50T-001\"}')")"
expect_str "ชำระบางส่วน 535 (ไม่ระบุอัตรา → 3%): ฐาน 500 WHT 15 รับจริง 520" "$(q -tA -v d="$P1" <<<"select concat_ws(',', :'d'::jsonb->>'whtRate', :'d'::jsonb->>'whtBase', :'d'::jsonb->>'whtAmount', :'d'::jsonb->>'amount', :'d'::jsonb->>'whtCertNo')")" "3.00,500.00,15.00,520.00,50T-001"
expect_str "สถานะชำระบางส่วน คงค้าง 535" "$(asv $VIEW $GA "select (d->>'payStatus') || ',' || (d->'balance'->>'outstanding') from (select $S.app_acct_document('$IV') d) x")" "partial,535.00"
expect_fail "ชำระเกินยอดค้างไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_record_payment('{\"docId\":\"$IV\",\"method\":\"cash\",\"settleAmount\":535.01}')")" "เกินยอดค้าง"
expect_str "ชำระส่วนที่เหลือด้วยพร้อมเพย์ 1% (แก้อัตราได้): ฐาน 500 WHT 5" "$(asv $ADV $GA "select (p->>'whtAmount') || ',' || (p->>'amount') from (select $S.app_acct_record_payment('{\"docId\":\"$IV\",\"method\":\"promptpay\",\"settleAmount\":535,\"withWht\":true,\"whtRate\":1}') p) x")" "5.00,530.00"
expect_str "ครบแล้วสถานะชำระแล้ว ยอด WHT รวม 20" "$(asv $VIEW $GA "select (d->>'payStatus') || ',' || (d->'balance'->>'wht') from (select $S.app_acct_document('$IV') d) x")" "paid,20.00"
P1ID="$(q -tA -v d="$P1" <<<"select :'d'::jsonb->>'paymentId'")"
expect_fail "แก้รายการรับเงินไม่ได้" "update $S.acct_payments set amount = 1, settle_amount = 16 where payment_id = '$P1ID'" "แก้ไขไม่ได้"
expect_str "ยกเลิกรายการรับเงิน → กลับเป็นชำระบางส่วน" "$(asv $ADV $GA "select $S.app_acct_void_payment('$P1ID', 'ยอดโอนผิด') is not null; select $S.app_acct_document('$IV') ->> 'payStatus'")" "partial"
# ราคารวม VAT: บิล 1070 → ฐาน 1000 ; ชำระเต็ม → WHT 30
q -c "$(as_sql $OA $GA "select $S.app_acct_set_settings('$SET_VAT'::jsonb || '{\"pricesIncludeVat\":true}')")" >/dev/null
IV2="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"partyId\":\"$PARTY\",\"lines\":[{\"kind\":\"labor\",\"name\":\"ค่าแรง\",\"qty\":1,\"unitPrice\":1070}]}') ->> 'docId'")"
expect_str "ราคารวม VAT 1070: ถอดฐาน 1000 VAT 70" "$(asv $VIEW $GA "select (d->>'base') || ',' || (d->>'vat') || ',' || (d->>'total') from (select $S.app_acct_document('$IV2') d) x")" "1000.00,70.00,1070.00"
expect_str "ชำระเต็ม 1070 หัก 3%: WHT จากฐาน 1000 = 30 (ไม่ใช่ 32.10) รับจริง 1040" "$(asv $ADV $GA "select (p->>'whtBase') || ',' || (p->>'whtAmount') || ',' || (p->>'amount') from (select $S.app_acct_record_payment('{\"docId\":\"$IV2\",\"method\":\"cheque\",\"reference\":\"เช็ค 001\",\"settleAmount\":1070,\"withWht\":true}') p) x")" "1000.00,30.00,1040.00"
q -c "$(as_sql $OA $GA "select $S.app_acct_set_settings('$SET_VAT')")" >/dev/null
# มัดจำ
DEP="$(asv $ADV $GA "select $S.app_acct_record_payment('{\"kind\":\"deposit\",\"method\":\"cash\",\"settleAmount\":200,\"jobRef\":\"job-1\",\"payerName\":\"ลูกค้า ทดสอบ\",\"depositTaxInvoice\":false}') ->> 'paymentId'")"
expect_str "เงินมัดจำที่ยังไม่ตัดแสดงในรายการ" "$(asv $VIEW $GA "select jsonb_array_length($S.app_acct_payments('{\"unappliedDeposits\":true}'))")" "1"
IV3="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"invoice\",\"buyer\":{\"name\":\"ลูกค้า ทดสอบ\"},\"jobRef\":\"job-1\",\"lines\":$L1}') ->> 'docId'")"
expect_str "ตัดมัดจำเข้ากับใบแจ้งหนี้ → ชำระบางส่วน คงค้าง 870" "$(asv $ADV $GA "select $S.app_acct_apply_deposit('$DEP', '$IV3') is not null; select (d->>'payStatus') || ',' || (d->'balance'->>'outstanding') from (select $S.app_acct_document('$IV3') d) x")" "partial,870.00"
expect_fail "ตัดมัดจำซ้ำไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_apply_deposit('$DEP', '$IV3')")" "ไม่พบเงินมัดจำ"

echo "== 9) ใบลดหนี้ / ใบเพิ่มหนี้"
expect_fail "ใบลดหนี้ต้องอ้างใบกำกับภาษี" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"credit_note\",\"reason\":\"x\",\"lines\":$L1}')")" "อ้างอิงใบกำกับภาษี"
expect_fail "ใบลดหนี้ต้องมีเหตุผล" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"credit_note\",\"refDocId\":\"$IV2\",\"lines\":$L1}')")" "เหตุผล"
expect_fail "ใบลดหนี้อ้างใบแจ้งหนี้ (ไม่ใช่ใบกำกับ) ไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"credit_note\",\"refDocId\":\"$IV3\",\"reason\":\"x\",\"lines\":$L1}')")" "อ้างอิงใบกำกับภาษี"
expect_fail "ลดหนี้เกินมูลค่าเดิมไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"credit_note\",\"refDocId\":\"$TXID\",\"reason\":\"คืนของ\",\"lines\":[{\"kind\":\"part\",\"name\":\"x\",\"qty\":1,\"unitPrice\":2000}]}')")" "เกินมูลค่าเดิม"
CN="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"credit_note\",\"refDocId\":\"$TXID\",\"reason\":\"คืนกันชน 1 ชิ้น\",\"lines\":[{\"kind\":\"part\",\"name\":\"กันชนหน้า (คืน)\",\"qty\":1,\"unitPrice\":250.25}]}')")"
expect_str "ใบลดหนี้ CN2612-0001 อ้างเลข/วันที่/มูลค่าเดิม VAT 17.52" "$(q -tA -v d="$CN" <<<"select concat_ws(',', :'d'::jsonb->>'docNo', :'d'::jsonb->'refDoc'->>'docNo', :'d'::jsonb->'refDoc'->>'base', :'d'::jsonb->>'vat')")" "CN2612-0001,TX2612-0001,1500.50,17.52"
expect_str "ยอดค้างของใบกำกับลดลง (1605.54 + เพิ่มหนี้ 80×1.07 − ลดหนี้ 267.77)" "$(asv $VIEW $GA "select (d->'balance'->>'credited') || ',' || (d->'balance'->>'debited') || ',' || (d->'balance'->>'outstanding') from (select $S.app_acct_document('$TXID') d) x")" "267.77,85.60,1423.37"

echo "== 10) ลูกหนี้คงค้าง + อายุหนี้"
expect_str "ลูกหนี้: แยกบริษัทประกัน/ลูกค้า + จำนวนวันจากวันครบกำหนดหรือวันที่เอกสาร" "$(asv $VIEW $GA "select string_agg((r->>'partyKind') || ':' || (r->>'days'), ',' order by r->>'docNo') from jsonb_array_elements($S.app_acct_receivables('2027-03-15')) r where r->>'docNo' in ('TX2612-0001','IV2612-0002')")" "insurer:94,company:64"
expect_str "ใบที่ชำระครบไม่อยู่ในลูกหนี้" "$(asv $VIEW $GA "select count(*) from jsonb_array_elements($S.app_acct_receivables('2027-03-15')) r where r->>'docId' = '$IV2'")" "0"
expect_fail "ช่างดูลูกหนี้ไม่ได้" "$(as_sql $MECH $GA "select $S.app_acct_receivables()")" "ไม่มีสิทธิ์"

echo "== 11) ภาษีซื้อ"
PU="{\"supplierName\":\"ร้านอะไหล่ ทดสอบ\",\"supplierTaxId\":\"0105537000023\",\"invoiceNo\":\"INV-77\",\"invoiceDate\":\"2026-12-05\",\"base\":1000,\"vat\":70,\"description\":\"ไฟหน้า\"}"
expect_str "บันทึกใบกำกับภาษีซื้อ (งวดตามวันที่ใบกำกับ)" "$(asv $ADV $GA "select (p->>'claimPeriod') || ',' || (p->>'total') from (select $S.app_acct_add_purchase('$PU') p) x")" "2026-12,1070.00"
expect_fail "บันทึกเลขซ้ำของผู้ขายเดิมไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_add_purchase('$PU')")" "บันทึกไว้แล้ว"
expect_str "ภาษีซื้อเกิน 6 เดือน: บันทึกได้ แต่ติดธงเตือน lateClaim" "$(asv $ADV $GA "select (p->>'lateClaim') || ',' || (p->>'claimPeriod') from (select $S.app_acct_add_purchase('$PU'::jsonb || '{\"invoiceNo\":\"INV-78\",\"invoiceDate\":\"2026-05-01\",\"claimPeriod\":\"2026-12\"}') p) x")" "true,2026-12"
expect_str "ภาษีซื้อภายใน 6 เดือน: ไม่ติดธง" "$(asv $ADV $GA "select p->>'lateClaim' from (select $S.app_acct_add_purchase('$PU'::jsonb || '{\"invoiceNo\":\"INV-79\",\"invoiceDate\":\"2026-06-01\",\"claimPeriod\":\"2026-12\"}') p) x")" "false"
expect_str "ใบกำกับภาษีซื้อลงเดือนของตัวเอง แต่บันทึกช้าเกิน 6 เดือน: บันทึกได้ + ติดธงเตือน" "$(TODAY=2026-12-11 asv $ADV $GA "select p->>'lateClaim' from (select $S.app_acct_add_purchase('$PU'::jsonb || '{\"invoiceNo\":\"INV-81\",\"invoiceDate\":\"2026-04-10\"}') p) x")" "true"
expect_fail "งวดขอใช้ภาษีซื้อก่อนเดือนของใบกำกับไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_add_purchase('$PU'::jsonb || '{\"invoiceNo\":\"INV-80\",\"invoiceDate\":\"2026-12-01\",\"claimPeriod\":\"2026-11\"}')")" "ไม่ก่อนเดือน"
expect_str "รายการภาษีซื้อรายเดือน (3 รายการ, ธงเตือนคงอยู่ในรายการ)" "$(asv $VIEW $GA "select jsonb_array_length($S.app_acct_purchases('2026-12')) || ',' || (select count(*) from jsonb_array_elements($S.app_acct_purchases('2026-12')) e where (e->>'lateClaim')::boolean)")" "3,1"

echo "== 12) ลายเซ็น + sha256 ของเนื้อหา"
IMG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
QT="$(asv $ADV $GA "select doc_id from $S.acct_documents where doc_no = 'QT2612-0001'" 2>/dev/null)"; QT="$(val "select doc_id from $S.acct_documents where doc_no = 'QT2612-0001'")"
SG="$(asv $ADV $GA "select $S.app_acct_sign('{\"targetKind\":\"document\",\"targetId\":\"$QT\",\"signerRole\":\"customer\",\"signerName\":\"ลูกค้า ทดสอบ\",\"imageData\":\"$IMG\"}')")"
expect_str "ลูกค้าเซ็นอนุมัติใบเสนอราคา: เก็บ sha256 = content_hash ของเอกสาร" "$(q -tA -v d="$SG" <<<"select (:'d'::jsonb->>'contentHash') = (select content_hash from $S.acct_documents where doc_id = '$QT')")" "t"
expect_str "ลายเซ็นเอกสารยังใช้ได้ (valid)" "$(asv $VIEW $GA "select string_agg((s->>'valid') || ':' || (s->>'signerRole'), ',') from jsonb_array_elements($S.app_acct_signatures('document', '$QT')) s")" "true:customer"
expect_fail "ช่างเซ็นแทนในระบบบัญชีไม่ได้" "$(as_sql $MECH $GA "select $S.app_acct_sign('{\"targetKind\":\"job_intake\",\"targetId\":\"job-1\",\"signerRole\":\"staff\",\"signerName\":\"ช่าง\",\"imageData\":\"$IMG\"}')")" "ไม่มีสิทธิ์"
expect_fail "รูปลายเซ็นต้องเป็น PNG" "$(as_sql $ADV $GA "select $S.app_acct_sign('{\"targetKind\":\"job_intake\",\"targetId\":\"job-1\",\"signerRole\":\"staff\",\"signerName\":\"x\",\"imageData\":\"data:text/html,hi\"}')")" "ไม่ถูกต้อง"
expect_ok "ลูกค้าเซ็นใบรับรถ" "$(as_sql $ADV $GA "select $S.app_acct_sign('{\"targetKind\":\"job_intake\",\"targetId\":\"job-1\",\"signerRole\":\"customer\",\"signerName\":\"ลูกค้า ทดสอบ\",\"imageData\":\"$IMG\"}')")"
expect_ok "พนักงานเซ็นส่งมอบรถ" "$(as_sql $ADV $GA "select $S.app_acct_sign('{\"targetKind\":\"job_handover\",\"targetId\":\"job-1\",\"signerRole\":\"staff\",\"signerName\":\"ที่ปรึกษา\",\"imageData\":\"$IMG\"}')")"
expect_str "ลายเซ็นใบรับรถ valid ก่อนแก้" "$(asv $VIEW $GA "select (s->>'valid') from jsonb_array_elements($S.app_acct_signatures('job_intake', 'job-1')) s")" "true"
q -c "update $S.jobs set mileage = '45999' where job_id = 'aaaaaaaa-0000-4000-8000-0000000000e1'" >/dev/null
expect_str "แก้เลขไมล์ในใบงาน → ลายเซ็นใบรับรถไม่ตรงเนื้อหา ต้องเซ็นใหม่" "$(asv $VIEW $GA "select (s->>'valid') || ',' || ((s->>'currentHash') <> (s->>'contentHash')) from jsonb_array_elements($S.app_acct_signatures('job_intake', 'job-1')) s")" "false,true"
q -c "update $S.jobs set mileage = '45210' where job_id = 'aaaaaaaa-0000-4000-8000-0000000000e1'" >/dev/null
expect_str "แก้กลับเป็นค่าเดิม → ตรงอีกครั้ง (hash ขึ้นกับเนื้อหาเท่านั้น)" "$(asv $VIEW $GA "select (s->>'valid') from jsonb_array_elements($S.app_acct_signatures('job_intake', 'job-1')) s")" "true"
q -c "insert into $S.job_part_lines (garage_id, branch_id, job_id, list, name) values ('$GA', 'aaaaaaaa-0000-4000-8000-0000000000b1', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'part', 'ไฟท้าย')" >/dev/null
expect_str "เพิ่มอะไหล่ในใบงาน → ลายเซ็นส่งมอบต้องเซ็นใหม่" "$(asv $VIEW $GA "select (s->>'valid') from jsonb_array_elements($S.app_acct_signatures('job_handover', 'job-1')) s")" "false"
expect_fail "ลายเซ็นแก้ไม่ได้" "update $S.acct_signatures set signer_name = 'คนอื่น'" "แก้ไขไม่ได้"
expect_fail "เซ็นเอกสารที่ยกเลิกแล้วไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_sign('{\"targetKind\":\"document\",\"targetId\":\"$AB\",\"signerRole\":\"customer\",\"signerName\":\"x\",\"imageData\":\"$IMG\"}')")" "ถูกยกเลิก"

echo "== 13) RLS แยกอู่"
expect_fail "เจ้าของอู่ B เลือกอู่ A → ไม่มีสิทธิ์" "$(as_sql $OB $GA "select $S.app_acct_documents()")" "ไม่มีสิทธิ์"
expect_str "เจ้าของอู่ B (อู่ที่เลือก = B) เห็นเอกสารของ A 0 แถว (อ่านตาราง)" "$(asv $OB $GB "select count(*) from $S.acct_documents")" "0"
expect_str "เจ้าของอู่ B เห็นเอกสารอู่ตัวเอง 0 ใบผ่านฟังก์ชัน" "$(asv $OB $GB "select jsonb_array_length($S.app_acct_documents())")" "0"
expect_fail "อู่ B อ่านเอกสารของ A ด้วยรหัสตรง ๆ ไม่ได้" "$(as_sql $OB $GB "select $S.app_acct_document('$TXID')")" "ไม่พบเอกสาร"
expect_fail "อู่ B รับชำระเข้าเอกสารของ A ไม่ได้" "$(as_sql $OB $GB "select $S.app_acct_record_payment('{\"docId\":\"$IV3\",\"method\":\"cash\",\"settleAmount\":1}')")" "ไม่พบเอกสาร"
expect_fail "อู่ B เซ็นใบงานของ A ไม่ได้" "$(as_sql $OB $GB "select $S.app_acct_sign('{\"targetKind\":\"job_intake\",\"targetId\":\"job-1\",\"signerRole\":\"customer\",\"signerName\":\"x\",\"imageData\":\"$IMG\"}')")" "ไม่พบเอกสาร"
expect_str "ช่างอ่านตารางเอกสารของอู่ตัวเองได้ 0 แถว (RLS)" "$(asv $MECH $GA "select count(*) from $S.acct_documents") $(asv $MECH $GA "select count(*) from $S.acct_payments") $(asv $MECH $GA "select count(*) from $S.acct_signatures")" "0 0 0"
expect_str "ผู้ชม (viewer) อ่านตารางเอกสารได้" "$(asv $VIEW $GA "select count(*) > 0 from $S.acct_documents")" "t"
expect_str "อู่ B เริ่มเลขของตัวเองที่ 0001 (แยกตัวนับต่ออู่)" "$(asv $OB $GB "select $S.app_acct_issue('{\"docType\":\"invoice\",\"buyer\":{\"name\":\"x\"},\"lines\":$L1}') ->> 'docNo'")" "IV2612-0001"

echo "== 15) ข้อกำหนดเจ้าของ 12 ธ.ค. 2026: ใบลดหนี้อ้างใบกำกับอย่างย่อไม่ได้ / ปี พ.ศ.-ค.ศ. / ใบกำกับภาษีค่ามัดจำ"
AB2="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice_abb\",\"lines\":$L1}') ->> 'docId'")"
expect_fail "ใบลดหนี้อ้างอิงใบกำกับภาษีอย่างย่อถูกปฏิเสธ" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"credit_note\",\"refDocId\":\"$AB2\",\"reason\":\"คืนของ\",\"lines\":[{\"kind\":\"part\",\"name\":\"คืน\",\"qty\":1,\"unitPrice\":10}]}')")" "อย่างย่อ"
expect_ok "ใบเพิ่มหนี้อ้างอิงใบกำกับภาษีอย่างย่อยังทำได้ (ไม่ได้ห้าม)" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"debit_note\",\"refDocId\":\"$AB2\",\"reason\":\"เพิ่ม\",\"buyer\":{\"name\":\"ลูกค้า\",\"address\":\"1 ถนน\"},\"lines\":[{\"kind\":\"part\",\"name\":\"เพิ่ม\",\"qty\":1,\"unitPrice\":10}]}')")"
# เจ้าของ 12 ธ.ค. 10:45: ช่องเลือก "ใบลดหนี้อ้างใบกำกับภาษีอย่างย่อ" ต่ออู่ ค่าเริ่มต้นปิด
expect_str "ค่าเริ่มต้นของช่องใบลดหนี้อ้างอย่างย่อ = ปิด" "$(asv $OA $GA "select $S.app_acct_settings() ->> 'cnAllowAbbreviated'")" "false"
expect_fail "ที่ปรึกษาเปิดช่องนี้ไม่ได้ (ตั้งค่าเฉพาะเจ้าของ)" "$(as_sql $ADV $GA "select $S.app_acct_set_settings('$SET_VAT'::jsonb || '{\"cnAllowAbbreviated\":true}')")" "เฉพาะเจ้าของ"
expect_str "เจ้าของเปิดช่องใบลดหนี้อ้างอย่างย่อ" "$(asv $OA $GA "select $S.app_acct_set_settings('$SET_VAT'::jsonb || '{\"cnAllowAbbreviated\":true}') ->> 'cnAllowAbbreviated'")" "true"
expect_str "บันทึกตั้งค่าโดยไม่ส่งคีย์นี้ = คงค่าเดิม (เปิดอยู่)" "$(asv $OA $GA "select $S.app_acct_set_settings('$SET_VAT') ->> 'cnAllowAbbreviated'")" "true"
CNA="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"credit_note\",\"refDocId\":\"$AB2\",\"reason\":\"คืนของ\",\"buyer\":{\"name\":\"ลูกค้า\",\"address\":\"1 ถนน\"},\"lines\":[{\"kind\":\"part\",\"name\":\"คืน\",\"qty\":1,\"unitPrice\":10}]}')")"
expect_str "เปิดแล้ว: ออกใบลดหนี้อ้างใบกำกับภาษีอย่างย่อได้" "$(q -tA -v d="$CNA" <<<"select (:'d'::jsonb->>'docType') || ',' || (:'d'::jsonb->'refDoc'->>'docType')")" "credit_note,tax_invoice_abb"
expect_str "เจ้าของปิดช่องกลับ" "$(asv $OA $GA "select $S.app_acct_set_settings('$SET_VAT'::jsonb || '{\"cnAllowAbbreviated\":false}') ->> 'cnAllowAbbreviated'")" "false"
expect_fail "ปิดแล้ว: ใบลดหนี้อ้างอย่างย่อถูกปฏิเสธอีกครั้ง" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"credit_note\",\"refDocId\":\"$AB2\",\"reason\":\"คืนของ\",\"buyer\":{\"name\":\"ลูกค้า\",\"address\":\"1 ถนน\"},\"lines\":[{\"kind\":\"part\",\"name\":\"คืน\",\"qty\":1,\"unitPrice\":10}]}')")" "อย่างย่อ"
expect_str "อู่ B ไม่ได้รับผลจากการตั้งค่าของอู่ A (ยังปิด)" "$(asv $OB $GB "select $S.app_acct_settings() ->> 'cnAllowAbbreviated'")" "false"
# ปีในเลขเอกสาร: สลับ ค.ศ. ↔ พ.ศ. กลางเดือน
RC_BEFORE="$(val "select last_number from $S.acct_counters where garage_id='$GA' and doc_type='receipt' and period_key='2612'")"
q -c "$(as_sql $OA $GA "select $S.app_acct_set_settings('$SET_VAT'::jsonb || '{\"docFormats\":{\"yearStyle\":\"be\"}}')")" >/dev/null
RC_BE="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"receipt\",\"buyer\":{\"name\":\"x\"},\"lines\":$L1}') ->> 'docNo'")"
expect_str "เปลี่ยนเป็น พ.ศ. กลางเดือน: ใช้เลขปี พ.ศ. (RC6912-…) และเริ่มชุดใหม่ที่ 0001" "$RC_BE" "RC6912-0001"
asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"receipt\",\"buyer\":{\"name\":\"x\"},\"lines\":$L1}')" >/dev/null
q -c "$(as_sql $OA $GA "select $S.app_acct_set_settings('$SET_VAT')")" >/dev/null
expect_str "เปลี่ยนกลับเป็น ค.ศ.: ตัวนับเดิมวิ่งต่อจากเลขล่าสุด ไม่เริ่มใหม่ ไม่ซ้ำ" "$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"receipt\",\"buyer\":{\"name\":\"x\"},\"lines\":$L1}') ->> 'docNo'")" "RC2612-$(printf '%04d' $((RC_BEFORE+1)))"
expect_eq "เลขที่เอกสารไม่ซ้ำทั้งอู่ต่อประเภท" "select count(*) = count(distinct doc_no) from $S.acct_documents where garage_id='$GA' and doc_type='receipt'" "t"
expect_fail "ผู้จัดการ/ที่ปรึกษาเปลี่ยนรูปแบบเลข (ตั้งค่า) ไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_set_settings('$SET_VAT'::jsonb || '{\"docFormats\":{\"yearStyle\":\"be\"}}')")" "เฉพาะเจ้าของ"
# มัดจำ ก) ออกใบกำกับภาษีตอนรับมัดจำ
DA="$(asv $ADV $GA "select $S.app_acct_record_payment('{\"kind\":\"deposit\",\"method\":\"transfer\",\"settleAmount\":1070,\"jobRef\":\"job-2\",\"payerName\":\"ลูกค้า มัดจำ ก\",\"depositTaxInvoice\":true}') ->> 'paymentId'")"
DB_="$(asv $ADV $GA "select $S.app_acct_record_payment('{\"kind\":\"deposit\",\"method\":\"cash\",\"settleAmount\":1000,\"jobRef\":\"job-3\",\"payerName\":\"ลูกค้า มัดจำ ข\",\"depositTaxInvoice\":false}') ->> 'paymentId'")"
expect_fail "มัดจำที่เลือกออกใบกำกับตอนใบสุดท้าย ออกใบกำกับภาษีค่ามัดจำไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"depositPaymentId\":\"$DB_\"}')")" "ตอนใบสุดท้าย"
DTA="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"depositPaymentId\":\"$DA\",\"partyId\":\"$PARTY\"}')")"
DTA_ID="$(q -tA -v d="$DTA" <<<"select :'d'::jsonb->>'docId'")"
expect_str "ใบกำกับภาษีค่ามัดจำ 1070 → ฐาน 1000 VAT 70, เป็นใบกำกับภาษีค่ามัดจำ, ไม่ใช่เอกสารตั้งหนี้" "$(q -tA -v d="$DTA" <<<"select concat_ws(',', :'d'::jsonb->>'base', :'d'::jsonb->>'vat', :'d'::jsonb->>'total', :'d'::jsonb->>'depositTaxInvoice', :'d'::jsonb->>'receivable')")" "1000.00,70.00,1070.00,true,false"
expect_fail "ออกใบกำกับภาษีค่ามัดจำซ้ำไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"depositPaymentId\":\"$DA\"}')")" "ออกใบกำกับภาษีแล้ว"
expect_fail "ยกเลิกเงินมัดจำที่ออกใบกำกับภาษีแล้วยังไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_void_payment('$DA', 'ทดสอบ')")" "ยกเลิกใบกำกับภาษีค่ามัดจำก่อน"
expect_str "ลูกหนี้ไม่รวมใบกำกับภาษีค่ามัดจำ" "$(asv $VIEW $GA "select count(*) from jsonb_array_elements($S.app_acct_receivables()) e where e->>'docId' = '$DTA_ID'")" "0"
IVA="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"invoice\",\"partyId\":\"$PARTY\",\"jobRef\":\"job-2\",\"lines\":$LINES}') ->> 'docId'")"
asv $ADV $GA "select $S.app_acct_apply_deposit('$DA', '$IVA')" >/dev/null
TXA="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"refDocId\":\"$IVA\",\"combinedReceipt\":true,\"lines\":$LINES}')")"
expect_str "ใบกำกับภาษีใบสุดท้ายแสดงมัดจำที่ออกใบกำกับแล้ว (ตัดออก ฐาน 1000 VAT 70)" "$(q -tA -v d="$TXA" <<<"select concat_ws(',', jsonb_array_length(:'d'::jsonb->'depositOffsets'), :'d'::jsonb->'depositOffsets'->0->>'base', :'d'::jsonb->'depositOffsets'->0->>'vat', :'d'::jsonb->>'total')")" "1,1000.00,70.00,1605.54"
expect_fail "ยกเลิกใบแจ้งหนี้ที่มีเงินมัดจำตัดเข้ามาไม่ได้ (ต้องยกเลิกรายการรับเงินก่อน)" "$(as_sql $ADV $GA "select $S.app_acct_cancel('$IVA', 'ทดสอบ')")" "รับชำระอ้างอิง"
# มัดจำ ข) ออกใบกำกับภาษีทีหลัง (ตอนใบสุดท้าย)
IVB="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"invoice\",\"partyId\":\"$PARTY\",\"jobRef\":\"job-3\",\"lines\":$LINES}') ->> 'docId'")"
asv $ADV $GA "select $S.app_acct_apply_deposit('$DB_', '$IVB')" >/dev/null
TXB="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"refDocId\":\"$IVB\",\"combinedReceipt\":true,\"lines\":$LINES}')")"
expect_str "มัดจำที่เลือกออกทีหลัง: ใบกำกับภาษีใบสุดท้ายไม่มีการตัดมัดจำ (VAT เต็มจำนวนครั้งเดียว)" "$(q -tA -v d="$TXB" <<<"select jsonb_array_length(:'d'::jsonb->'depositOffsets')")" "0"
expect_str "รายการเอกสารบอกใบกำกับภาษีค่ามัดจำ" "$(asv $VIEW $GA "select count(*) from jsonb_array_elements($S.app_acct_documents('{}')) e where (e->>'depositTaxInvoice')::boolean")" "1"
expect_str "ช่างอ่านตารางผูกใบกำกับภาษีค่ามัดจำไม่ได้" "$(q -tA -c "$(as_sql $MECH $GA "select count(*) from $S.acct_deposit_tax")" 2>&1 | tail -1)" "0"

echo "== 16) ใบกำกับภาษีใบสุดท้าย: ใบเดียวต่อใบงาน + ยกเลิกแล้วออกใบใหม่ (เจ้าของอนุมัติ 12 ธ.ค. 11:04)"
jx() { q -tA -v d="$1" <<<"select $2"; }
TXA_ID="$(jx "$TXA" ":'d'::jsonb->>'docId'")"; TXA_NO="$(jx "$TXA" ":'d'::jsonb->>'docNo'")"
expect_fail "ใบงานนี้มีใบกำกับภาษีเต็มรูปใช้งานอยู่แล้ว ออกใบที่สอง (ระบุใบงาน) ไม่ได้ — กันตัดมัดจำซ้ำ" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"partyId\":\"$PARTY\",\"jobRef\":\"job-2\",\"lines\":$LINES}')")" "ใช้งานอยู่แล้ว"
expect_fail "ออกใบกำกับภาษีใบที่สองจากใบแจ้งหนี้ใบเดียวกัน (ไม่ระบุใบงาน) ก็ไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"refDocId\":\"$IVA\",\"lines\":$LINES}')")" "ใช้งานอยู่แล้ว"
expect_ok "ใบกำกับภาษีอย่างย่อของใบงานเดียวกันยังออกได้ (กฎนี้เฉพาะใบกำกับภาษีเต็มรูป)" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice_abb\",\"jobRef\":\"job-2\",\"lines\":$L1}')")"
expect_ok "ใบกำกับภาษีเต็มรูปของใบงานอื่นออกได้" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"partyId\":\"$PARTY\",\"jobRef\":\"job-4\",\"lines\":$LINES}')")"
expect_ok "ใบเพิ่มหนี้/ใบลดหนี้ยังเป็นทางแก้ไข (ใบเพิ่มหนี้อ้างใบกำกับภาษีใบสุดท้าย)" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"debit_note\",\"refDocId\":\"$TXA_ID\",\"reason\":\"เพิ่มค่าแรง\",\"lines\":$L1}')")"
asv $ADV $GA "select count(*) from $S.acct_documents" >/dev/null
# ยกเลิกแล้วออกใบใหม่ (ใบ TXA อ้างใบแจ้งหนี้ IVA ที่มีมัดจำ DA ตัดอยู่) — ต้องยกเลิกใบเพิ่มหนี้ที่อ้างก่อน
expect_fail "มีใบเพิ่มหนี้อ้างอิงอยู่ → ยกเลิกแล้วออกใหม่ไม่ได้ (ต้องยกเลิกใบนั้นก่อน)" "$(as_sql $ADV $GA "select $S.app_acct_void_reissue('{\"docId\":\"$TXA_ID\",\"reason\":\"ทดสอบ\"}')")" "มีเอกสารอื่นอ้างอิง"
DN_ID="$(val "select doc_id from $S.acct_documents where garage_id='$GA' and ref_doc_id='$TXA_ID' and status='issued' limit 1")"
q -c "$(as_sql $ADV $GA "select $S.app_acct_cancel('$DN_ID', 'ทดสอบ')")" >/dev/null
expect_fail "ไม่ใส่เหตุผลไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_void_reissue('{\"docId\":\"$TXA_ID\",\"reason\":\" \"}')")" "ใส่เหตุผล"
expect_fail "ผู้ดูอย่างเดียว (viewer) ยกเลิกแล้วออกใหม่ไม่ได้" "$(as_sql $VIEW $GA "select $S.app_acct_void_reissue('{\"docId\":\"$TXA_ID\",\"reason\":\"ทดสอบ\"}')")" "ไม่มีสิทธิ์"
expect_fail "ช่างยกเลิกแล้วออกใหม่ไม่ได้" "$(as_sql $MECH $GA "select $S.app_acct_void_reissue('{\"docId\":\"$TXA_ID\",\"reason\":\"ทดสอบ\"}')")" "ไม่มีสิทธิ์"
expect_fail "อู่ B ยกเลิกแล้วออกใหม่ใบของอู่ A ไม่ได้" "$(as_sql $OB $GB "select $S.app_acct_void_reissue('{\"docId\":\"$TXA_ID\",\"reason\":\"ทดสอบ\"}')")" "ไม่พบเอกสาร"
ABB_ID="$(val "select doc_id from $S.acct_documents where garage_id='$GA' and doc_type='tax_invoice_abb' and job_ref='job-2' limit 1")"
expect_fail "ใบกำกับภาษีอย่างย่อใช้ปุ่มนี้ไม่ได้ (เฉพาะใบกำกับภาษีเต็มรูป)" "$(as_sql $ADV $GA "select $S.app_acct_void_reissue('{\"docId\":\"$ABB_ID\",\"reason\":\"ทดสอบ\"}')")" "เฉพาะใบกำกับภาษีเต็มรูป"
expect_fail "ใบกำกับภาษีค่ามัดจำใช้ปุ่มนี้ไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_void_reissue('{\"docId\":\"$DTA_ID\",\"reason\":\"ทดสอบ\"}')")" "ใบกำกับภาษีค่ามัดจำ"
expect_fail "ส่ง replacesDocId ตรง ๆ ที่ app_acct_issue ไม่ได้ (ต้องผ่านปุ่มยกเลิกแล้วออกใหม่)" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"replacesDocId\":\"$TXA_ID\",\"partyId\":\"$PARTY\",\"lines\":$LINES}')")" "ยกเลิกแล้วออกใบใหม่"
RS="$(asv $ADV $GA "select $S.app_acct_void_reissue('{\"docId\":\"$TXA_ID\",\"reason\":\"ชื่อลูกค้าผิด\"}')")"
RS_ID="$(jx "$RS" ":'d'::jsonb->>'docId'")"; RS_NO="$(jx "$RS" ":'d'::jsonb->>'docNo'")"
expect_str "ใบใหม่ได้เลขใหม่และอ้าง \"ออกแทน\" ใบเดิม" "$(jx "$RS" "(:'d'::jsonb->>'status') || ',' || (:'d'::jsonb->>'replacesDocNo')")" "issued,$TXA_NO"
expect_eq "เลขใบใหม่ไม่ซ้ำใบเดิม" "select '$RS_NO' <> '$TXA_NO'" "t"
expect_str "ใบเดิมถูกเก็บไว้ (ไม่ลบ) สถานะยกเลิก เก็บเหตุผล" "$(val "select count(*) || ',' || max(status) || ',' || max(cancel_reason) from $S.acct_documents where garage_id='$GA' and doc_id='$TXA_ID'")" "1,cancelled,ยกเลิกแล้วออกใบใหม่: ชื่อลูกค้าผิด"
expect_str "ใบเดิมบอกว่าถูกแทนด้วยใบใหม่" "$(asv $VIEW $GA "select (d->>'replacedByDocNo') || ',' || (d->>'status') from (select $S.app_acct_document('$TXA_ID') d) x")" "$RS_NO,cancelled"
expect_eq "ใบกำกับภาษีเต็มรูปที่ใช้งานอยู่ของใบงาน job-2 เหลือใบเดียว" "select count(*) from $S.acct_documents where garage_id='$GA' and doc_type='tax_invoice' and status='issued' and job_ref='job-2' and not exists (select 1 from $S.acct_deposit_tax l where l.doc_id = acct_documents.doc_id)" "1"
expect_str "มัดจำถูกตัดที่ใบใหม่ 1 ครั้ง (ฐาน 1000 VAT 70)" "$(jx "$(asv $VIEW $GA "select $S.app_acct_document('$RS_ID')")" "jsonb_array_length(:'d'::jsonb->'depositOffsets') || ',' || (:'d'::jsonb->'depositOffsets'->0->>'base') || ',' || (:'d'::jsonb->'depositOffsets'->0->>'vat')")" "1,1000.00,70.00"
expect_eq "ใบกำกับภาษีที่ใช้งานอยู่ที่ตัดมัดจำมีใบเดียว (ใบเดิมที่ยกเลิกไม่นับ)" "select count(*) from jsonb_array_elements((select $S.app_acct_documents('{\"jobRef\":\"job-2\"}') from (select set_config('request.jwt.claims','{\"sub\":\"$VIEW\",\"role\":\"authenticated\"}',false), set_config('app.garage_id','$GA',false)) z)) e where e->>'docType'='tax_invoice' and e->>'status'='issued' and jsonb_array_length(e->'depositOffsets') > 0" "1"
expect_fail "ใบที่ยกเลิกแล้วยกเลิกแล้วออกใหม่ซ้ำไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_void_reissue('{\"docId\":\"$TXA_ID\",\"reason\":\"ซ้ำ\"}')")" "ถูกยกเลิกแล้ว"
expect_fail "ออกใบที่สองซ้ำหลังออกแทนแล้วก็ยังไม่ได้ (ใบใหม่ใช้งานอยู่)" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"partyId\":\"$PARTY\",\"jobRef\":\"job-2\",\"lines\":$LINES}')")" "ใช้งานอยู่แล้ว"
# ใบกำกับภาษีที่ไม่อ้างใบแจ้งหนี้ + รับเงินแล้ว: รายการรับเงินย้ายตามใบใหม่
TXD="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"partyId\":\"$PARTY\",\"lines\":$LINES}')")"
TXD_ID="$(jx "$TXD" ":'d'::jsonb->>'docId'")"
asv $ADV $GA "select $S.app_acct_record_payment('{\"docId\":\"$TXD_ID\",\"method\":\"cash\",\"settleAmount\":500}')" >/dev/null
expect_fail "ยอดใบใหม่น้อยกว่ายอดที่รับชำระแล้ว → ปฏิเสธ (ธุรกรรมย้อนกลับ ใบเดิมยังใช้งานอยู่)" "$(as_sql $ADV $GA "select $S.app_acct_void_reissue('{\"docId\":\"$TXD_ID\",\"reason\":\"ลดยอด\",\"doc\":{\"lines\":[{\"kind\":\"labor\",\"name\":\"x\",\"qty\":1,\"unitPrice\":100}]}}')")" "น้อยกว่ายอดที่รับชำระ"
expect_str "หลังปฏิเสธ ใบเดิมยังออกอยู่ และไม่มีใบแทน" "$(val "select (select status from $S.acct_documents where doc_id='$TXD_ID') || ',' || (select count(*) from $S.acct_documents where replaces_doc_id='$TXD_ID')")" "issued,0"
PAY_BEFORE="$(val "select count(*) from $S.acct_payments where garage_id='$GA' and voided_at is null")"
RD="$(asv $ADV $GA "select $S.app_acct_void_reissue('{\"docId\":\"$TXD_ID\",\"reason\":\"แก้รายการ\",\"doc\":{\"lines\":[{\"kind\":\"labor\",\"name\":\"ค่าแรงใหม่\",\"qty\":1,\"unitPrice\":2000}]}}')")"
RD_ID="$(jx "$RD" ":'d'::jsonb->>'docId'")"
expect_str "รายการรับเงินย้ายตามไปที่ใบใหม่ (ค้างชำระ = 2140 − 500)" "$(asv $VIEW $GA "select (d->'balance'->>'settled') || ',' || (d->'balance'->>'outstanding') from (select $S.app_acct_document('$RD_ID') d) x")" "500.00,1640.00"
expect_eq "รายการรับเงินชี้ใบใหม่ ไม่ชี้ใบที่ยกเลิก" "select count(*) from $S.acct_payments where garage_id='$GA' and voided_at is null and doc_id='$RD_ID' and root_doc_id='$RD_ID'" "1"
expect_str "ใบเดิม (ยกเลิก) ไม่เป็นลูกหนี้ ไม่มียอดค้าง" "$(asv $VIEW $GA "select count(*) from jsonb_array_elements($S.app_acct_receivables()) e where e->>'docId' = '$TXD_ID'")" "0"
expect_ok "ใบลดหนี้/ใบเพิ่มหนี้ยังออกจากใบที่ออกแทนได้" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"credit_note\",\"refDocId\":\"$RD_ID\",\"reason\":\"ลดราคา\",\"lines\":[{\"kind\":\"labor\",\"name\":\"ลด\",\"qty\":1,\"unitPrice\":100}]}')")"
expect_str "สำเนา = เนื้อหาเดิม: เปิดอ่านซ้ำได้ชุดเดียวกัน (เลขที่/วันที่/รายการ/ยอด/hash ไม่เปลี่ยน)" "$(asv $VIEW $GA "select (a = b)::text from (select $S.app_acct_document('$RS_ID') - 'balance' - 'payments' - 'related' - 'signatures' a, $S.app_acct_document('$RS_ID') - 'balance' - 'payments' - 'related' - 'signatures' b) x")" "true"

# ใบที่ยกเลิกแล้วออกใบใหม่: ไม่แสดงรายการรับเงิน/มัดจำที่ย้ายไปใบใหม่ และไม่นับซ้ำที่ใด
expect_str "ใบที่ยกเลิก (ถูกแทน) ไม่มีรายการรับเงินในบล็อกการชำระเงิน" "$(asv $VIEW $GA "select jsonb_array_length(d->'payments') from (select $S.app_acct_document('$TXA_ID') d) x")" "0"
expect_str "ใบที่ยกเลิก (ถูกแทน) ไม่แสดงบรรทัดหักมัดจำที่ย้ายไปใบใหม่" "$(asv $VIEW $GA "select jsonb_array_length(d->'depositOffsets') from (select $S.app_acct_document('$TXA_ID') d) x")" "0"
expect_str "ใบใหม่แสดงมัดจำที่ตัดมา 1 รายการ" "$(asv $VIEW $GA "select jsonb_array_length(d->'payments') from (select $S.app_acct_document('$RS_ID') d) x")" "1"
expect_str "ใบเก่า (ยกเลิก) ที่เป็นต้นเรื่องของตัวเอง: ไม่มีรายการรับเงิน (ย้ายไปใบใหม่)" "$(asv $VIEW $GA "select jsonb_array_length(d->'payments') from (select $S.app_acct_document('$TXD_ID') d) x")" "0"
expect_str "ใบใหม่ของใบเก่า: รายการรับเงิน 1 รายการ" "$(asv $VIEW $GA "select jsonb_array_length(d->'payments') from (select $S.app_acct_document('$RD_ID') d) x")" "1"
expect_eq "รายการรับเงิน/มัดจำไม่ถูกทำซ้ำ: จำนวนแถวที่ยังไม่ยกเลิกของอู่ A ไม่เพิ่ม" "select count(*) from $S.acct_payments where garage_id='$GA' and voided_at is null" "$PAY_BEFORE"
expect_eq "ไม่มีรายการรับเงินที่ชี้ใบที่ยกเลิกแล้วออกใบใหม่ (TXA/TXD)" "select count(*) from $S.acct_payments where garage_id='$GA' and voided_at is null and (doc_id in ('$TXA_ID','$TXD_ID') or root_doc_id in ('$TXA_ID','$TXD_ID'))" "0"
expect_str "ลูกหนี้: ใบใหม่ (ต้นเรื่องของตัวเอง) รับแล้ว 500 ค้าง 1640 ครั้งเดียว ; ใบที่ยกเลิกไม่อยู่ในลูกหนี้" "$(asv $VIEW $GA "select count(*) || ',' || coalesce(max(e->>'settled'),'') || ',' || coalesce(max(e->>'outstanding'),'') from jsonb_array_elements($S.app_acct_receivables()) e where e->>'docId' in ('$RD_ID','$TXD_ID')")" "1,500.00,1533.00"
expect_str "ใบแจ้งหนี้ IVA (ต้นเรื่องของ TXA) รับชำระ/มัดจำ 1070 ครั้งเดียว คงค้าง 535.54 (ไม่ถูกนับซ้ำหลังออกแทน)" "$(asv $VIEW $GA "select (d->'balance'->>'settled') || ',' || (d->'balance'->>'outstanding') from (select $S.app_acct_document('$IVA') d) x")" "1070.00,535.54"

echo "== 17) ใบสำคัญจ่าย (payment voucher)"
asv $OA $GA "select $S.app_acct_set_settings('$SET_VAT')" >/dev/null
VJ='{"payee":{"name":"นายช่าง ฟรีแลนซ์","address":"9 ถนนทดสอบ","taxId":""},"lines":[{"name":"ค่าแรงจ้างพ่นสี","amount":3000},{"name":"ค่าวัสดุ","amount":2000}],"method":"transfer","reference":"SCB 1234","withWht":true,"note":"ทดสอบ"}'
V1="$(asv $ADV $GA "select $S.app_acct_issue_voucher('$VJ')")"
V1_ID="$(jx "$V1" ":'d'::jsonb->>'voucherId'")"
expect_str "ใบสำคัญจ่ายใบแรก: เลข PV2612-0001 ยอด 5000 หัก ณ ที่จ่าย 3% = 150 จ่ายสุทธิ 4850" "$(jx "$V1" "(:'d'::jsonb->>'docNo') || ',' || (:'d'::jsonb->>'total') || ',' || (:'d'::jsonb->>'whtRate') || ',' || (:'d'::jsonb->>'whtAmount') || ',' || (:'d'::jsonb->>'netPaid')")" "PV2612-0001,5000.00,3.00,150.00,4850.00"
expect_str "ฐานหัก ณ ที่จ่าย = ยอดก่อน VAT (ไม่มี VAT = 5000) และบันทึกข้อมูลอู่ผู้จ่ายไว้" "$(jx "$V1" "(:'d'::jsonb->>'whtBase') || ',' || (:'d'::jsonb->'payer'->>'taxId')")" "5000.00,0105558096348"
V2="$(asv $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"ร้านวัสดุ\"},\"lines\":[{\"name\":\"อะไหล่เบ็ดเตล็ด รวม VAT\",\"amount\":1070}],\"vat\":70,\"method\":\"cash\",\"withWht\":true,\"whtRate\":3}')")"
expect_str "รวม VAT 70: ฐาน 1000 → หัก 30 จ่ายสุทธิ 1040 ; เลขรัน 0002" "$(jx "$V2" "(:'d'::jsonb->>'docNo') || ',' || (:'d'::jsonb->>'whtBase') || ',' || (:'d'::jsonb->>'whtAmount') || ',' || (:'d'::jsonb->>'netPaid')")" "PV2612-0002,1000.00,30.00,1040.00"
V3="$(asv $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"ค่าน้ำ\"},\"lines\":[{\"name\":\"ค่าน้ำประปา\",\"amount\":420.5}],\"method\":\"cash\"}')")"
expect_str "ไม่หัก ณ ที่จ่าย: จ่ายสุทธิ = ยอดรวม" "$(jx "$V3" "(:'d'::jsonb->>'whtAmount') || ',' || (:'d'::jsonb->>'netPaid')")" "0.00,420.50"
expect_fail "วิธีจ่ายต้องเป็น เงินสด/โอน/เช็ค" "$(as_sql $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\"},\"lines\":[{\"name\":\"a\",\"amount\":10}],\"method\":\"promptpay\"}')")" "เลือกวิธีจ่ายเงิน"
expect_fail "ต้องมีชื่อผู้รับเงิน" "$(as_sql $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\" \"},\"lines\":[{\"name\":\"a\",\"amount\":10}],\"method\":\"cash\"}')")" "ชื่อผู้รับเงิน"
expect_fail "ต้องมีรายการ" "$(as_sql $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\"},\"lines\":[],\"method\":\"cash\"}')")" "อย่างน้อย 1 รายการ"
expect_fail "จำนวนเงินต้องมากกว่า 0" "$(as_sql $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\"},\"lines\":[{\"name\":\"a\",\"amount\":0}],\"method\":\"cash\"}')")" "มากกว่า 0"
expect_fail "อัตราหัก ณ ที่จ่ายเกิน 15% ไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\"},\"lines\":[{\"name\":\"a\",\"amount\":100}],\"method\":\"cash\",\"withWht\":true,\"whtRate\":20}')")" "0–15"
expect_fail "VAT ที่รวมอยู่ต้องน้อยกว่ายอดรวม" "$(as_sql $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\"},\"lines\":[{\"name\":\"a\",\"amount\":100}],\"method\":\"cash\",\"vat\":100}')")" "น้อยกว่ายอดรวม"
expect_fail "เลขผู้เสียภาษีผู้รับเงินผิด" "$(as_sql $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\",\"taxId\":\"1234567890123\"},\"lines\":[{\"name\":\"a\",\"amount\":100}],\"method\":\"cash\"}')")" "เลขประจำตัวผู้เสียภาษีของผู้รับเงิน"
expect_fail "วันที่ในอนาคตไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\"},\"lines\":[{\"name\":\"a\",\"amount\":100}],\"method\":\"cash\",\"issueDate\":\"2026-12-30\"}')")" "อนาคต"
expect_fail "ผู้ดูอย่างเดียวออกใบสำคัญจ่ายไม่ได้" "$(as_sql $VIEW $GA "select $S.app_acct_issue_voucher('$VJ')")" "ไม่มีสิทธิ์"
expect_fail "ช่างออกใบสำคัญจ่ายไม่ได้" "$(as_sql $MECH $GA "select $S.app_acct_issue_voucher('$VJ')")" "ไม่มีสิทธิ์"
expect_fail "ผู้ตรวจ QC อ่านใบสำคัญจ่ายไม่ได้" "$(as_sql $QCI $GA "select $S.app_acct_vouchers()")" "ไม่มีสิทธิ์"
expect_str "ผู้ดูอย่างเดียวอ่านรายการได้ (3 ใบ)" "$(asv $VIEW $GA "select jsonb_array_length($S.app_acct_vouchers('2026-12'))")" "3"
expect_str "ช่างอ่านตารางใบสำคัญจ่ายตรงไม่ได้ (RLS) 0 แถว" "$(q -tA -c "$(as_sql $MECH $GA "select count(*) from $S.acct_vouchers")" 2>&1 | tail -1)" "0"
expect_fail "อู่ B อ่านใบสำคัญจ่ายของอู่ A ไม่ได้" "$(as_sql $OB $GB "select $S.app_acct_voucher('$V1_ID')")" "ไม่พบใบสำคัญจ่าย"
expect_fail "ใบสำคัญจ่ายที่ออกแล้วแก้ไม่ได้" "update $S.acct_vouchers set total = 1 where voucher_id = '$V1_ID'" "แก้ไขไม่ได้"
expect_fail "ใบสำคัญจ่ายลบไม่ได้" "delete from $S.acct_vouchers where voucher_id = '$V1_ID'" "ลบไม่ได้"
expect_fail "role authenticated เขียนตารางใบสำคัญจ่ายตรงไม่ได้" "$(as_sql $ADV $GA "insert into $S.acct_vouchers (garage_id, doc_no, seq, issue_date, total, method, net_paid, content_hash) values ('$GA', 'X', 99, now(), 1, 'cash', 1, repeat('a', 64))")" "permission denied"
# ลายเซ็น 3 ตำแหน่ง
for R in payer payee approver; do
  expect_ok "เซ็นใบสำคัญจ่าย ($R)" "$(as_sql $ADV $GA "select $S.app_acct_sign_voucher('{\"voucherId\":\"$V1_ID\",\"signerRole\":\"$R\",\"signerName\":\"คน $R\",\"imageData\":\"$IMG\"}')")"
done
expect_fail "ตำแหน่งผู้เซ็นต้องเป็น ผู้จ่ายเงิน/ผู้รับเงิน/ผู้อนุมัติ" "$(as_sql $ADV $GA "select $S.app_acct_sign_voucher('{\"voucherId\":\"$V1_ID\",\"signerRole\":\"customer\",\"signerName\":\"x\",\"imageData\":\"$IMG\"}')")" "เลือกผู้เซ็น"
expect_fail "รูปลายเซ็นต้องเป็น PNG" "$(as_sql $ADV $GA "select $S.app_acct_sign_voucher('{\"voucherId\":\"$V1_ID\",\"signerRole\":\"payer\",\"signerName\":\"x\",\"imageData\":\"data:image/jpeg;base64,xx\"}')")" "รูปลายเซ็น"
expect_fail "ผู้ดูอย่างเดียวเซ็นแทนไม่ได้" "$(as_sql $VIEW $GA "select $S.app_acct_sign_voucher('{\"voucherId\":\"$V1_ID\",\"signerRole\":\"payer\",\"signerName\":\"x\",\"imageData\":\"$IMG\"}')")" "ไม่มีสิทธิ์"
expect_str "ใบสำคัญจ่ายมีลายเซ็น 3 ตำแหน่ง ตรงเนื้อหา" "$(asv $VIEW $GA "select string_agg((s->>'signerRole') || ':' || (s->>'valid'), ',' order by s->>'signerRole') from jsonb_array_elements($S.app_acct_voucher('$V1_ID')->'signatures') s")" "approver:true,payee:true,payer:true"
expect_str "รายการแสดงตำแหน่งที่เซ็นแล้ว" "$(asv $VIEW $GA "select jsonb_array_length(e->'signedRoles') from jsonb_array_elements($S.app_acct_vouchers('2026-12')) e where e->>'docNo' = 'PV2612-0001'")" "3"
# ผูกรายการภาษีซื้อ
PUR="$(val "select purchase_id from $S.acct_purchases where garage_id='$GA' and voided_at is null limit 1")"
V4="$(asv $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"ผู้ขายอะไหล่\"},\"lines\":[{\"name\":\"ชำระค่าอะไหล่ตามใบกำกับภาษีซื้อ\",\"amount\":2000}],\"method\":\"cheque\",\"reference\":\"เช็ค 000123\",\"purchaseId\":\"$PUR\"}')")"
expect_str "ผูกรายการภาษีซื้อ: ใบสำคัญจ่ายแสดงเลขใบกำกับซื้อ และรายการภาษีซื้อแสดงเลขใบสำคัญจ่าย" "$(jx "$V4" "(:'d'::jsonb->>'purchaseInvoiceNo') <> ''")|$(asv $VIEW $GA "select (e->>'voucherNo') from jsonb_array_elements($S.app_acct_purchases(null)) e where e->>'purchaseId' = '$PUR'")" "t|$(jx "$V4" ":'d'::jsonb->>'docNo'")"
expect_fail "ผูกรายการภาษีซื้อที่ไม่มีอยู่ไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\"},\"lines\":[{\"name\":\"a\",\"amount\":10}],\"method\":\"cash\",\"purchaseId\":\"$GA\"}')")" "ไม่พบรายการภาษีซื้อ"
# ยกเลิก
V3_ID="$(jx "$V3" ":'d'::jsonb->>'voucherId'")"
expect_fail "ยกเลิกใบสำคัญจ่ายต้องมีเหตุผล" "$(as_sql $ADV $GA "select $S.app_acct_void_voucher('$V3_ID', ' ')")" "ใส่เหตุผล"
expect_str "ยกเลิกใบสำคัญจ่าย: เก็บใบไว้ เลขที่เดิม สถานะยกเลิก พร้อมเหตุผล" "$(asv $ADV $GA "select (v->>'status') || ',' || (v->>'docNo') || ',' || (v->>'voidReason') from (select $S.app_acct_void_voucher('$V3_ID', 'กรอกผิด') v) x")" "cancelled,PV2612-0003,กรอกผิด"
expect_fail "ยกเลิกซ้ำไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_void_voucher('$V3_ID', 'ซ้ำ')")" "ยกเลิกไปแล้ว"
expect_fail "เซ็นใบสำคัญจ่ายที่ยกเลิกแล้วไม่ได้" "$(as_sql $ADV $GA "select $S.app_acct_sign_voucher('{\"voucherId\":\"$V3_ID\",\"signerRole\":\"payer\",\"signerName\":\"x\",\"imageData\":\"$IMG\"}')")" "ถูกยกเลิกแล้ว"
expect_str "ใบที่ยกเลิกยังอยู่ในรายการ (4 ใบ) และเลขที่ไม่ถูกใช้ซ้ำ (ใบถัดไป 0005)" "$(asv $VIEW $GA "select jsonb_array_length($S.app_acct_vouchers('2026-12'))")|$(asv $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\"},\"lines\":[{\"name\":\"a\",\"amount\":10}],\"method\":\"cash\"}') ->> 'docNo'")" "4|PV2612-0005"
# ปี พ.ศ.
asv $OA $GA "select $S.app_acct_set_settings('$SET_VAT'::jsonb || '{\"docFormats\":{\"yearStyle\":\"be\"}}')" >/dev/null
expect_str "ตั้งปี พ.ศ.: เลขใบสำคัญจ่ายใช้ปี พ.ศ. (PV6912-0001)" "$(asv $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\"},\"lines\":[{\"name\":\"a\",\"amount\":10}],\"method\":\"cash\"}') ->> 'docNo'")" "PV6912-0001"
asv $OA $GA "select $S.app_acct_set_settings('$SET_VAT')" >/dev/null
expect_str "ตั้งคำนำหน้าเลขใบสำคัญจ่ายเองได้ (เจ้าของ)" "$(asv $OA $GA "select $S.app_acct_set_settings('$SET_VAT'::jsonb || '{\"docFormats\":{\"payment_voucher\":{\"prefix\":\"PAY\",\"period\":\"year\"}}}') -> 'docFormats' -> 'payment_voucher' ->> 'prefix'")" "PAY"
expect_str "คำนำหน้า/งวดใหม่ใช้กับใบถัดไป (PAY2026-0001)" "$(asv $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\"},\"lines\":[{\"name\":\"a\",\"amount\":10}],\"method\":\"cash\"}') ->> 'docNo'")" "PAY2026-0001"
asv $OA $GA "select $S.app_acct_set_settings('$SET_VAT'::jsonb || '{\"docFormats\":{\"payment_voucher\":{\"prefix\":\"PV\",\"period\":\"month\"}}}')" >/dev/null

echo "== 18) ลายเซ็นไม่บังคับ (เจ้าของ 12 ธ.ค. 11:52): ออก/พิมพ์ได้โดยไม่เซ็น ; พิมพ์ชื่ออย่างเดียวได้"
expect_ok "ออกใบเสนอราคาโดยไม่เซ็นได้" "$(as_sql $ADV $GA "select $S.app_acct_issue('{\"docType\":\"quotation\",\"partyId\":\"$PARTY\",\"lines\":$LINES}')")"
NS_ID="$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"tax_invoice\",\"partyId\":\"$PARTY\",\"combinedReceipt\":true,\"lines\":$LINES}') ->> 'docId'")"
expect_str "ใบกำกับภาษี/ใบเสร็จที่ยังไม่เซ็น: อ่านได้ ลายเซ็น 0 รายการ" "$(asv $VIEW $GA "select jsonb_array_length($S.app_acct_document('$NS_ID') -> 'signatures')")" "0"
expect_str "ใบเสร็จรับเงินที่ยังไม่เซ็น: ออกได้" "$(asv $ADV $GA "select $S.app_acct_issue('{\"docType\":\"receipt\",\"refDocId\":\"$NS_ID\",\"lines\":$LINES}') ->> 'status'")" "issued"
NSV="$(asv $ADV $GA "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"ผู้รับทดสอบ\"},\"lines\":[{\"name\":\"ค่าจ้าง\",\"amount\":1000}],\"method\":\"cash\"}') ->> 'voucherId'")"
expect_str "ใบสำคัญจ่ายที่ยังไม่เซ็น: อ่านได้ ลายเซ็น 0 รายการ" "$(asv $VIEW $GA "select jsonb_array_length($S.app_acct_voucher('$NSV') -> 'signatures')")" "0"
expect_ok "พิมพ์ชื่ออย่างเดียว (ไม่ต้องวาด) บนเอกสารได้" "$(as_sql $ADV $GA "select $S.app_acct_sign('{\"targetKind\":\"document\",\"targetId\":\"$NS_ID\",\"signerRole\":\"customer\",\"signerName\":\"ลูกค้า พิมพ์ชื่อ\",\"imageData\":\"\"}')")"
expect_str "บันทึกเป็นชื่อ ไม่มีรูป และยังตรงกับเนื้อหา" "$(asv $VIEW $GA "select (e->>'signerName') || ',' || (e->>'imageData') || ',' || (e->>'valid') from jsonb_array_elements($S.app_acct_signatures('document', '$NS_ID')) e")" "ลูกค้า พิมพ์ชื่อ,,true"
expect_ok "พิมพ์ชื่ออย่างเดียวบนใบรับรถ/ส่งมอบรถได้" "$(as_sql $ADV $GA "select $S.app_acct_sign('{\"targetKind\":\"job_intake\",\"targetId\":\"job-1\",\"signerRole\":\"staff\",\"signerName\":\"พนักงาน\",\"imageData\":\"\"}')")"
expect_ok "พิมพ์ชื่ออย่างเดียวบนใบสำคัญจ่ายได้" "$(as_sql $ADV $GA "select $S.app_acct_sign_voucher('{\"voucherId\":\"$NSV\",\"signerRole\":\"approver\",\"signerName\":\"ผู้อนุมัติ\",\"imageData\":\"\"}')")"
expect_str "ใบสำคัญจ่าย: ชื่ออย่างเดียว ไม่มีรูป" "$(asv $VIEW $GA "select (e->>'signerName') || ',' || (e->>'imageData') from jsonb_array_elements($S.app_acct_voucher('$NSV') -> 'signatures') e")" "ผู้อนุมัติ,"
expect_fail "ไม่ใส่ชื่อยังไม่ได้ (ทั้งเอกสาร)" "$(as_sql $ADV $GA "select $S.app_acct_sign('{\"targetKind\":\"document\",\"targetId\":\"$NS_ID\",\"signerRole\":\"staff\",\"signerName\":\" \",\"imageData\":\"\"}')")" "ใส่ชื่อผู้เซ็น"
expect_fail "ไม่ใส่ชื่อยังไม่ได้ (ใบสำคัญจ่าย)" "$(as_sql $ADV $GA "select $S.app_acct_sign_voucher('{\"voucherId\":\"$NSV\",\"signerRole\":\"payer\",\"signerName\":\"\",\"imageData\":\"\"}')")" "ใส่ชื่อผู้เซ็น"
expect_fail "รูปที่ไม่ใช่ PNG ยังถูกปฏิเสธ" "$(as_sql $ADV $GA "select $S.app_acct_sign('{\"targetKind\":\"document\",\"targetId\":\"$NS_ID\",\"signerRole\":\"staff\",\"signerName\":\"x\",\"imageData\":\"data:image/jpeg;base64,AAAA\"}')")" "รูปลายเซ็น"
expect_ok "วาดลายเซ็นแบบเดิมยังได้" "$(as_sql $ADV $GA "select $S.app_acct_sign('{\"targetKind\":\"document\",\"targetId\":\"$NS_ID\",\"signerRole\":\"staff\",\"signerName\":\"พนักงาน\",\"imageData\":\"$IMG\"}')")"
expect_eq "check ของ image_data ผ่อนแล้ว (รับ '' ได้) ทั้งสองตาราง" "select count(*) from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='$S' and c.relname in ('acct_signatures','acct_voucher_signatures') and k.conname like '%image_data_check' and pg_get_constraintdef(k.oid) like '%image_data = %'" "2"
echo "== 14) ลบอู่ (คอนโซล) ลบข้อมูลบัญชีตาม (cascade)"
q -c "$(as_sql $OA $GC "select $S.app_acct_set_settings('$SET_VAT'); select $S.app_acct_issue('{\"docType\":\"tax_invoice_abb\",\"lines\":$L1}');")" >/dev/null
GCDOC="$(val "select doc_id from $S.acct_documents where garage_id='$GC' limit 1")"
q -c "$(as_sql $OA $GC "select $S.app_acct_sign('{\"targetKind\":\"document\",\"targetId\":\"$GCDOC\",\"signerRole\":\"customer\",\"signerName\":\"x\",\"imageData\":\"$IMG\"}'); select $S.app_acct_record_payment('{\"docId\":\"$GCDOC\",\"method\":\"cash\",\"settleAmount\":1070}')")" >/dev/null
GCV="$(asv $OA $GC "select $S.app_acct_issue_voucher('{\"payee\":{\"name\":\"x\"},\"lines\":[{\"name\":\"a\",\"amount\":10}],\"method\":\"cash\"}') ->> 'voucherId'")"
q -c "$(as_sql $OA $GC "select $S.app_acct_sign_voucher('{\"voucherId\":\"$GCV\",\"signerRole\":\"payer\",\"signerName\":\"x\",\"imageData\":\"$IMG\"}')")" >/dev/null
q -c "update $S.garages set status = 'suspended' where garage_id = '$GC'" >/dev/null
expect_ok "ผู้ดูแลแพลตฟอร์มลบอู่ C ที่มีเอกสาร/รับเงิน/ลายเซ็นได้" "$(as_sql $PADM - "select $S.platform_delete_garage('$GC', 'garage-c')")"
expect_eq "ไม่เหลือข้อมูลบัญชีของอู่ C" "select (select count(*) from $S.acct_documents where garage_id='$GC') + (select count(*) from $S.acct_payments where garage_id='$GC') + (select count(*) from $S.acct_signatures where garage_id='$GC') + (select count(*) from $S.acct_settings where garage_id='$GC')" "0"
expect_eq "ไม่เหลือใบสำคัญจ่าย/ลายเซ็นของอู่ C" "select (select count(*) from $S.acct_vouchers where garage_id='$GC') + (select count(*) from $S.acct_voucher_signatures where garage_id='$GC')" "0"
expect_eq "อู่ A ไม่ถูกแตะ" "select count(*) > 90 from $S.acct_documents where garage_id='$GA'" "t"

echo
echo "สรุป: ผ่าน $pass  ไม่ผ่าน $fail"
[ "$fail" = 0 ]
