#!/usr/bin/env bash
# ฐานข้อมูลทดลองบนเครื่อง (Postgres ชั่วคราว) จำลองการตั้งค่าเว็บสาธิตหลายอู่ทั้งชุด ด้วยข้อมูลสังเคราะห์เท่านั้น
#   role auprom_demo_rls / auprom_demo_app + schema auprom_mt_demo (+ _app) + อู่สังเคราะห์ 1 อู่ (ข้อมูลรูปร่างระบบจริง)
# ใช้: scripts/local-mt-demo.sh <โฟลเดอร์ทำงาน> <อีเมลเจ้าของ>   → พิมพ์ PGPORT/โฟลเดอร์ ; รหัสผ่านอยู่ในไฟล์ <โฟลเดอร์>/app-url (600)
# หยุด: pg_ctl -D <โฟลเดอร์>/data stop
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
work="${1:?work dir}"; owner="${2:?owner email}"
if [ -z "${PGBIN:-}" ]; then
  if command -v initdb >/dev/null 2>&1; then PGBIN="$(dirname "$(command -v initdb)")"
  else for d in /usr/lib/postgresql/*/bin /workspace/*/pgsql/*/bin; do [ -x "$d/initdb" ] && PGBIN="$d"; done; fi
fi
mkdir -p "$work"; chmod 700 "$work"
port="${PGPORT:-56$((RANDOM % 90 + 10))}"
"$PGBIN/initdb" -D "$work/data" -U postgres --auth-local=trust --auth-host=scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$work/data" -o "-p $port -k $work -c listen_addresses=127.0.0.1" -l "$work/pg.log" start -w >/dev/null
q() { "$PGBIN/psql" -X -q -h "$work" -p "$port" -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
pw="$(node -e 'console.log(require("crypto").randomBytes(24).toString("base64url"))')"
q -c "create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
      create role auprom_demo_rls nologin noinherit;" >/dev/null
q -v pw="$pw" <<<"create role auprom_demo_app login noinherit password :'pw';" >/dev/null
q -f "$root/supabase/migrations/20261205090000_auprom_mt_demo.sql" >/dev/null
q -f "$root/supabase/demo/auprom_mt_demo_setup.sql" >/dev/null
node "$root/scripts/gen-shaped-fixture.mjs" --out "$work/shaped" --owner-key "email:$owner" --jobs 40 >/dev/null
node "$root/scripts/mt-migrate.mjs" export --root "$work/shaped" --owner-key "email:$owner" --out-doc "$work/doc.json" --out-side "$work/side.json" >/dev/null
node "$root/scripts/mt-migrate-sql.mjs" --doc "$work/doc.json" --slug demo-shaped --owner-email "$owner" --schema auprom_mt_demo --mode import > "$work/import.sql"
q -f "$work/import.sql" 2>&1 | grep -E "garage_id=|ERROR" || true
q -v e="$owner" <<<"select auprom_mt_demo.grant_platform_admin(:'e', 'local test');" >/dev/null
umask 077
echo "postgres://auprom_demo_app:$pw@127.0.0.1:$port/postgres" > "$work/app-url"
echo "PGPORT=$port WORK=$work"
