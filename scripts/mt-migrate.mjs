#!/usr/bin/env node
// เครื่องมือย้ายข้อมูลระบบจริงเข้าโครงสร้างหลายอู่ (ทำงานกับ "โฟลเดอร์สำเนาของที่เก็บไฟล์" เท่านั้น — ไม่ต่อระบบจริง)
//   export      อ่าน shops/<ownerKey>/ (garage.json + ประวัติ + เครื่อง) → ไฟล์ doc.json / side.json
//   sql         พิมพ์ SQL ย้ายข้อมูล (--mode dry-run: ซ้อมแล้ว ROLLBACK | import: ตรวจตรงทุกข้อจึง commit)
//   media       คัดลอกรูป shops/<ownerKey>/media → garages/<garageId>/media  (ค่าเริ่มต้นคือ dry-run ; --execute yes จึงเขียนจริง ; ไม่ลบ/ไม่ย้ายต้นทาง)
//   media-verify เทียบแถวตาราง media (rows.json) กับไฟล์ปลายทางและต้นทางทีละไบต์
// ตัวอย่าง:
//   node scripts/mt-migrate.mjs export --root ./storage-copy --owner-key email:x@y --out-doc doc.json --out-side side.json
//   node scripts/mt-migrate.mjs sql --root ./storage-copy --owner-key email:x@y --slug my-garage --owner-email x@y --mode dry-run > dry.sql
//   node scripts/mt-migrate.mjs media --root ./storage-copy --owner-key email:x@y --garage-id <uuid> --legacy-key user:<id> [--execute yes]
//   node scripts/mt-migrate.mjs media-verify --root ./storage-copy --owner-key email:x@y --garage-id <uuid> --rows rows.json
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildMigrationSql } from "./mt-migrate-sql.mjs";
import { collectMediaRefs, copyMedia, dirStorage, exportShop, planMediaCopy, summarizePlan, verifyMedia } from "./mt-migration-lib.mjs";

function parseArgs(argv) {
  const out = { _: [], "legacy-key": [] };
  const [cmd, ...rest] = argv;
  out.cmd = cmd;
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i]?.replace(/^--/, "");
    if (!key || rest[i + 1] === undefined) throw new Error(`argument ไม่ครบ: ${rest[i]}`);
    if (key === "legacy-key") out["legacy-key"].push(rest[i + 1]);
    else out[key] = rest[i + 1];
  }
  return out;
}

// อ่านต้นทางจาก --root ; ไฟล์ปลายทาง (garages/...) อ่าน/เขียนที่ --dest-root (ไม่ระบุ = --root เดียวกัน เหมือนที่เก็บไฟล์จริงที่ใช้ bucket เดียว)
function splitStorage(args) {
  const source = dirStorage(args.root);
  const dest = args["dest-root"] ? dirStorage(args["dest-root"]) : source;
  return {
    download: (p) => (p.startsWith("garages/") ? dest.download(p) : source.download(p)),
    upload: (p, body, type) => dest.upload(p, body, type),
    list: (p) => source.list(p),
  };
}

function need(args, ...keys) {
  for (const k of keys) if (!args[k]) throw new Error(`ต้องมี --${k}`);
}

export async function main(argv, io = { out: (t) => process.stdout.write(t), err: (t) => console.error(t) }) {
  const args = parseArgs(argv);
  switch (args.cmd) {
    case "export": {
      need(args, "root", "owner-key", "out-doc", "out-side");
      const { doc, side, skippedHistoryFiles } = await exportShop({ storage: dirStorage(args.root), ownerKey: args["owner-key"] });
      writeFileSync(args["out-doc"], JSON.stringify(doc));
      writeFileSync(args["out-side"], JSON.stringify(side));
      io.out(JSON.stringify({ jobs: doc.jobs?.length ?? 0, customers: doc.customers?.length ?? 0, history: side.history.length, deviceSeats: side.deviceSeats.length, mediaRefs: collectMediaRefs(doc).length, skippedHistoryFiles }) + "\n");
      return 0;
    }
    case "sql": {
      need(args, "root", "owner-key", "slug");
      const { doc, side } = await exportShop({ storage: dirStorage(args.root), ownerKey: args["owner-key"] });
      io.out(
        buildMigrationSql({ doc, side, slug: args.slug, ownerEmail: args["owner-email"] ?? null, schema: args.schema ?? "auprom_mt_dev", mode: args.mode ?? "dry-run", acceptSkips: args["accept-skips"] === "yes" }),
      );
      return 0;
    }
    case "media": {
      need(args, "root", "owner-key", "garage-id");
      const storage = splitStorage(args);
      const { doc } = await exportShop({ storage, ownerKey: args["owner-key"] });
      const items = await planMediaCopy({ doc, ownerKey: args["owner-key"], legacyKeys: args["legacy-key"], garageId: args["garage-id"], storage });
      const report = await copyMedia({ items, storage, dryRun: args.execute !== "yes" });
      io.out(JSON.stringify({ plan: summarizePlan(items), report }, null, 2) + "\n");
      return report.ok ? 0 : 1;
    }
    case "media-verify": {
      need(args, "root", "owner-key", "garage-id", "rows");
      const storage = splitStorage(args);
      const { doc } = await exportShop({ storage, ownerKey: args["owner-key"] });
      const result = await verifyMedia({
        doc,
        ownerKey: args["owner-key"],
        legacyKeys: args["legacy-key"],
        garageId: args["garage-id"],
        storage,
        dbRows: JSON.parse(readFileSync(args.rows, "utf8")),
      });
      io.out(JSON.stringify(result, null, 2) + "\n");
      return result.ok ? 0 : 1;
    }
    default:
      throw new Error("คำสั่ง: export | sql | media | media-verify");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(2);
    },
  );
}
