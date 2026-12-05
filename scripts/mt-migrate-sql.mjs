#!/usr/bin/env node
// สร้าง SQL ย้าย garage.json หนึ่งไฟล์เข้า schema หลายอู่ พร้อม "ตรวจความตรงกันในธุรกรรมเดียวกัน"
//   --mode dry-run  (ค่าเริ่มต้น) import + reconcile แล้วพิมพ์รายงานทุกข้อ จากนั้น ROLLBACK เสมอ → ไม่มีอะไรถูกบันทึก
//   --mode import   import + reconcile ; ถ้ามีข้อใดไม่ตรง ธุรกรรมล้ม (ไม่ commit) ; ตรงทุกข้อจึง commit และพิมพ์ batch_id
// สคริปต์นี้ไม่ต่อฐานข้อมูลใด ๆ — แค่พิมพ์ SQL ให้คนตรวจแล้วรันเองด้วย psql (ON_ERROR_STOP=1)
// ใช้: node scripts/mt-migrate-sql.mjs --doc garage.json --slug my-garage [--owner-email a@b.c] [--side side.json]
//        [--schema auprom_mt_dev] [--mode dry-run|import] [--accept-skips yes] > migrate.sql
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { dollarQuote } from "./mt-import-sql.mjs";

const FORBIDDEN = new Set(["public", "auprom", "auprom_dev", "auth", "storage"]);

function sqlString(value) {
  return value == null ? "null" : `'${String(value).replace(/'/g, "''")}'`;
}

export function buildMigrationSql({ doc, slug, ownerEmail = null, side = {}, schema = "auprom_mt_dev", mode = "dry-run", acceptSkips = false }) {
  if (!/^auprom_mt(_[a-z0-9]+)?$/.test(schema) || FORBIDDEN.has(schema)) {
    throw new Error(`schema ไม่อนุญาต: ${schema} (ต้องขึ้นต้นด้วย auprom_mt)`);
  }
  if (mode !== "dry-run" && mode !== "import") throw new Error("mode ต้องเป็น dry-run หรือ import");
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug ?? "")) throw new Error("slug ต้องเป็น a-z 0-9 - (2-41 ตัว)");
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || typeof doc.shop !== "object" || doc.shop === null) {
    throw new Error("ไฟล์ไม่ใช่ garage.json (ต้องมี shop)");
  }
  if (ownerEmail != null && !/^[^@\s]+@[^@\s]+$/.test(ownerEmail)) throw new Error("owner email ไม่ถูกต้อง");
  const docQ = dollarQuote(JSON.stringify(doc));
  const sideQ = dollarQuote(JSON.stringify(side ?? {}));
  const report = mode === "dry-run";
  let tag;
  do tag = `mt${randomBytes(5).toString("hex")}`;
  while (docQ.includes(`$${tag}$`) || sideQ.includes(`$${tag}$`));
  return [
    `-- ย้าย garage.json → ${schema} (slug ${slug}) โหมด ${mode} สร้างโดย scripts/mt-migrate-sql.mjs`,
    report
      ? "-- DRY RUN: ทุกอย่างถูก ROLLBACK ท้ายไฟล์ ไม่มีข้อมูลค้างในฐานข้อมูล ; อ่านรายงานจากบรรทัด NOTICE"
      : "-- IMPORT: ธุรกรรมเดียว ; ถ้าตรวจความตรงกันไม่ผ่านแม้ข้อเดียวจะล้มทั้งหมดโดยไม่ commit ; ย้อนกลับหลัง commit: select " + schema + ".undo_import('<batch_id>');",
    "-- ห้ามรันกับฐานจริงจนกว่าเจ้าของอนุมัติตาม docs/multi-tenant-migration-runbook.md",
    "begin;",
    `do $${tag}$`,
    "declare",
    `  doc jsonb := ${docQ}::jsonb;`,
    `  side jsonb := ${sideQ}::jsonb;`,
    "  b uuid; g uuid; r record; bad integer := 0; total integer := 0;",
    "begin",
    `  b := ${schema}.import_garage_json(doc, ${sqlString(slug)}, ${sqlString(ownerEmail)}, side);`,
    `  select garage_id into g from ${schema}.import_batches where batch_id = b;`,
    `  for r in select * from ${schema}.reconcile_garage_json(doc, g, side, ${acceptSkips ? "true" : "false"}) loop`,
    "    total := total + 1;",
    "    if not r.ok then bad := bad + 1; end if;",
    "    raise notice '% | % | คาด % | ได้ %', case when r.ok then 'OK  ' else 'FAIL' end, r.check_name, r.expected, r.actual;",
    "  end loop;",
    "  raise notice 'garage_id=% batch_id=% ตรวจ % ข้อ ไม่ตรง % ข้อ', g, b, total, bad;",
    report
      ? "  raise notice 'DRY RUN: จะ rollback ทั้งหมด';"
      : "  if bad > 0 then raise exception 'reconcile ไม่ผ่าน % ข้อ — ยกเลิกการย้ายทั้งหมด (ไม่ commit)', bad; end if;",
    "end",
    `$${tag}$;`,
    report ? "rollback;" : "commit;",
    "",
  ].join("\n");
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, "");
    if (!key || argv[i + 1] === undefined) throw new Error(`argument ไม่ครบ: ${argv[i]}`);
    out[key] = argv[i + 1];
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (!args.doc || !args.slug) throw new Error("ต้องมี --doc และ --slug");
    const doc = JSON.parse(readFileSync(args.doc, "utf8"));
    const side = args.side ? JSON.parse(readFileSync(args.side, "utf8")) : {};
    process.stdout.write(
      buildMigrationSql({
        doc,
        slug: args.slug,
        ownerEmail: args["owner-email"] ?? null,
        side,
        schema: args.schema ?? "auprom_mt_dev",
        mode: args.mode ?? "dry-run",
        acceptSkips: args["accept-skips"] === "yes",
      }),
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
