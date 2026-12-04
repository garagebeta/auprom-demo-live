#!/usr/bin/env bash
# สร้างไฟล์ SQL ของ auprom v2 (prod = schema auprom, dev = schema auprom_dev) จาก template เดียวกัน
# ไฟล์สองชุดจึงต่างกันที่ชื่อ schema เท่านั้น ใช้: scripts/gen-schema-v2.sh [--check]
#   --check  ไม่เขียนไฟล์ แค่ตรวจว่าไฟล์ที่ commit ตรงกับ template (ใช้ในเทสต์)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tpl="$root/supabase/templates"
check=0
[ "${1:-}" = "--check" ] && check=1
status=0

emit() { # template schema outfile
  local out
  out="$(mktemp)"
  sed -e "s/__SCHEMA__/$2/g" -e "s/__PFX__/$2/g" "$tpl/$1" > "$out"
  if [ "$check" = 1 ]; then
    if ! cmp -s "$out" "$3"; then echo "ไม่ตรง template: $3"; status=1; fi
    rm -f "$out"
  else
    mkdir -p "$(dirname "$3")"
    mv "$out" "$3"
    echo "เขียน ${3#$root/}"
  fi
}

for pair in "auprom:" "auprom_dev:_dev"; do
  schema="${pair%%:*}"; suffix="${pair#*:}"
  emit auprom_v2.sql.tpl "$schema" "$root/supabase/migrations/20261204090000_auprom_v2${suffix}.sql"
  emit auprom_v2_rollback.sql.tpl "$schema" "$root/supabase/rollbacks/20261204090000_auprom_v2${suffix}.sql"
  emit manual_1_backfill.sql.tpl "$schema" "$root/supabase/manual/auprom_v2_1_backfill${suffix}.sql"
  emit manual_2_validate_fks.sql.tpl "$schema" "$root/supabase/manual/auprom_v2_2_validate_fks${suffix}.sql"
  emit manual_3_set_not_null.sql.tpl "$schema" "$root/supabase/manual/auprom_v2_3_set_not_null${suffix}.sql"
  emit manual_4_swap_counter_unique.sql.tpl "$schema" "$root/supabase/manual/auprom_v2_4_swap_counter_unique${suffix}.sql"
done
exit $status
