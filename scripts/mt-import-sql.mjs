#!/usr/bin/env node
// สร้างไฟล์ SQL สำหรับย้าย garage.json หนึ่งไฟล์เข้า schema หลายอู่ (เรียก import_garage_json)
// สคริปต์นี้ไม่ต่อฐานข้อมูลใด ๆ — แค่พิมพ์ SQL ออกมา ให้คนตรวจแล้วรันเองบนฐานทดสอบ
// ใช้: node scripts/mt-import-sql.mjs --doc garage.json --slug my-garage [--owner-email a@b.c] [--side side.json] [--schema auprom_mt_dev] > import.sql
// ผลลัพธ์ทั้งไฟล์อยู่ใน transaction เดียว และพิมพ์ batch_id ไว้ใช้กับ undo_import
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const FORBIDDEN = new Set(["public", "auprom", "auprom_dev", "auth", "storage"]);

export function dollarQuote(text) {
  let tag;
  do tag = `j${randomBytes(6).toString("hex")}`;
  while (text.includes(`$${tag}$`));
  return `$${tag}$${text}$${tag}$`;
}

function sqlString(value) {
  return value == null ? "null" : `'${String(value).replace(/'/g, "''")}'`;
}

export function buildImportSql({ doc, slug, ownerEmail = null, side = {}, schema = "auprom_mt_dev" }) {
  if (!/^auprom_mt(_[a-z0-9]+)?$/.test(schema) || FORBIDDEN.has(schema)) {
    throw new Error(`schema ไม่อนุญาต: ${schema} (ต้องขึ้นต้นด้วย auprom_mt)`);
  }
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug ?? "")) throw new Error("slug ต้องเป็น a-z 0-9 - (2-41 ตัว)");
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || typeof doc.shop !== "object" || doc.shop === null) {
    throw new Error("ไฟล์ไม่ใช่ garage.json (ต้องมี shop)");
  }
  if (ownerEmail != null && !/^[^@\s]+@[^@\s]+$/.test(ownerEmail)) throw new Error("owner email ไม่ถูกต้อง");
  const docJson = JSON.stringify(doc);
  const sideJson = JSON.stringify(side ?? {});
  return [
    `-- import garage.json → ${schema} (slug ${slug}) สร้างโดย scripts/mt-import-sql.mjs`,
    "-- ห้ามรันกับฐานจริงจนกว่าเจ้าของอนุมัติ ; ย้อนกลับ: select " + schema + ".undo_import('<batch_id>');",
    "begin;",
    `select ${schema}.import_garage_json(${dollarQuote(docJson)}::jsonb, ${sqlString(slug)}, ${sqlString(ownerEmail)}, ${dollarQuote(sideJson)}::jsonb) as batch_id;`,
    "commit;",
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
      buildImportSql({ doc, slug: args.slug, ownerEmail: args["owner-email"] ?? null, side, schema: args.schema ?? "auprom_mt_dev" }),
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
