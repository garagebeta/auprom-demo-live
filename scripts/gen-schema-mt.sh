#!/usr/bin/env bash
# สร้างไฟล์ SQL ของ schema หลายอู่ (multi-tenant) จาก template เดียว
#   prod = auprom_mt, dev = auprom_mt_dev, test = auprom_mt_test (ใช้ทดสอบบนฐานแยก)
# ใช้: scripts/gen-schema-mt.sh [--check]   (--check = ไม่เขียน แค่ตรวจว่าไฟล์ที่ commit ตรง template)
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

for pair in "auprom_mt:" "auprom_mt_dev:_dev" "auprom_mt_test:_test"; do
  schema="${pair%%:*}"; suffix="${pair#*:}"
  emit auprom_mt.sql.tpl "$schema" "$root/supabase/migrations/20261205090000_auprom_mt${suffix}.sql"
  emit auprom_mt_rollback.sql.tpl "$schema" "$root/supabase/rollbacks/20261205090000_auprom_mt${suffix}.sql"
done
exit $status
