import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildMigrationSql } from "./mt-migrate-sql.mjs";
import { main } from "./mt-migrate.mjs";
import { buildShapedFixture, writeShapedStorage } from "./gen-shaped-fixture.mjs";
import {
  appStorage,
  collectMediaRefs,
  copyMedia,
  destMediaPath,
  dirStorage,
  exportShop,
  keptJobs,
  memoryStorage,
  pathSafe,
  planMediaCopy,
  sha256,
  sourceMediaPath,
  summarizePlan,
  verifyMedia,
} from "./mt-migration-lib.mjs";

const G = "0b6f1c1e-2f0a-4b5e-9a57-1c2d3e4f5a6b";

test("pathSafe / media paths match the app (garage-cloud.server.ts) character for character", () => {
  const app = readFileSync(new URL("../src/lib/garage-cloud.server.ts", import.meta.url), "utf8");
  assert.match(app, /const trimmed = value\.trim\(\)\.toLowerCase\(\);\s*const safe = trimmed\.replace\(\/\[\^a-z0-9\._-\]\+\/g, "_"\)\.replace\(\/\^_\+\|_\+\$\/g, ""\);\s*return \(safe \|\| "shop"\)\.slice\(0, 120\);/);
  // legacy shops keep shops/<key>/media/<id>.txt ; multi-garage keys use garages/<id>/media/<id>.txt (the copy target)
  assert.match(app, /storageFolderFor\(ownerKey, \(key\) => `shops\/\$\{pathSafe\(key\)\}`\)/);
  assert.match(app, /return `\$\{shopFolder\(ownerKey\)\}\/media\/\$\{pathSafe\(id\)\}\.txt`;/);
  const tenant = readFileSync(new URL("../src/lib/tenant/tenant.ts", import.meta.url), "utf8");
  assert.match(tenant, /return `garages\/\$\{garageId\}`;/);
  assert.equal(pathSafe("email:Someone@Example.test"), "email_someone_example.test");
  assert.equal(pathSafe("  "), "shop");
  assert.equal(sourceMediaPath("email:a@b.c", "abc123"), "shops/email_a_b.c/media/abc123.txt");
  assert.equal(destMediaPath(G, "media:AbC-1_x"), `garages/${G}/media/abc-1_x.txt`);
});

test("shaped fixture is deterministic and has every kind of record the live blob has", () => {
  const a = buildShapedFixture({ seed: 7 });
  const b = buildShapedFixture({ seed: 7 });
  assert.equal(JSON.stringify(a.doc), JSON.stringify(b.doc));
  assert.notEqual(JSON.stringify(a.doc), JSON.stringify(buildShapedFixture({ seed: 8 }).doc));
  const jobs = a.doc.jobs;
  assert.ok(jobs.length >= 80 && a.doc.customers.length >= 60 && a.doc.shop.stockItems.length >= 40 && a.doc.shop.stockMoves.length >= 80);
  const has = (f) => assert.ok(jobs.some(f), String(f));
  has((j) => j.jobType === "insurance" && j.claims.length > 0 && j.claims.some((c) => c.lines?.length));
  has((j) => j.claims.some((c) => c.source === "emcs" && c.eclaimNo));
  has((j) => j.installments.length > 1);
  has((j) => j.laborLines.length > 1 && j.partLines.length > 0);
  has((j) => j.cashLines?.length > 0);
  has((j) => j.docs.length > 0);
  has((j) => Object.keys(j.invoiceDocs ?? {}).length > 0);
  has((j) => j.extraQuotes?.length > 0 && j.quotes);
  has((j) => j.extraInvoices?.length > 0);
  has((j) => j.damages.some((d) => d.photos.length > 0));
  has((j) => j.driveFolderId);
  assert.ok(a.doc.blacklist.length >= 5 && a.side.history.length >= 20);
  // ไม่มีข้อมูลจริง: ทุกอีเมลเป็นโดเมนทดสอบ
  const emails = JSON.stringify(a.doc).match(/[\w.+-]+@[\w.-]+/g) ?? [];
  assert.ok(emails.every((e) => /@(example\.test|sample)/.test(e) || /^@/.test(e) || e.includes("@sample")), emails.join(","));
});

test("collectMediaRefs follows import rules (kept jobs only, all four sources, de-duplicated)", () => {
  const doc = {
    jobs: [
      { id: "a", album: ["media:one", "https://x/y.jpg", "data:abc"], afterAlbum: ["media:two"], claims: [{ album: ["media:three"] }], damages: [{ photos: ["media:one", "media:four"] }], docs: [{ dataUrl: "media:five" }, { dataUrl: "data:image/png;base64,xx" }] },
      { id: "a", album: ["media:skipped"] },
      { id: "", album: ["media:blankid"] },
    ],
  };
  assert.deepEqual(collectMediaRefs(doc), ["media:blankid", "media:five", "media:four", "media:one", "media:three", "media:two"]);
  assert.equal(keptJobs(doc).length, 2);
});

test("media copy: dry-run writes nothing; execute copies, verifies, never touches the source; re-run is a no-op", async () => {
  const fx = buildShapedFixture({ seed: 3, jobs: 30 });
  const legacyKey = "user:legacy-sample-user";
  const files = {};
  for (const [id, body] of Object.entries(fx.media)) files[sourceMediaPath(fx.ownerKey, id)] = body;
  for (const [id, body] of Object.entries(fx.legacyMedia)) files[sourceMediaPath(legacyKey, id)] = body;
  const st = memoryStorage(files);
  const before = new Map(st.files);
  const plan = await planMediaCopy({ doc: fx.doc, ownerKey: fx.ownerKey, legacyKeys: [legacyKey], garageId: G, storage: st });
  const refs = collectMediaRefs(fx.doc);
  assert.equal(plan.length, refs.length);
  assert.equal(summarizePlan(plan).toCopy, refs.length);
  assert.ok(plan.some((p) => p.source.includes("legacy-sample-user")), "legacy key lookup used");

  const dry = await copyMedia({ items: plan, storage: st, dryRun: true });
  assert.equal(dry.copied, 0);
  assert.deepEqual([...st.files.keys()].sort(), [...before.keys()].sort());

  const run = await copyMedia({ items: plan, storage: st, dryRun: false });
  assert.equal(run.copied, refs.length);
  assert.equal(run.verified, refs.length);
  assert.equal(run.ok, true);
  for (const [path, body] of before) assert.equal(st.files.get(path), body, `source untouched: ${path}`);
  for (const p of plan) assert.equal(st.files.get(p.dest), st.files.get(p.source));
  assert.equal([...st.files.keys()].filter((k) => k.startsWith(`garages/${G}/media/`)).length, refs.length);

  const again = await planMediaCopy({ doc: fx.doc, ownerKey: fx.ownerKey, legacyKeys: [legacyKey], garageId: G, storage: st });
  assert.equal(summarizePlan(again).alreadySame, refs.length);
  const second = await copyMedia({ items: again, storage: st, dryRun: false });
  assert.equal(second.copied, 0);
  assert.equal(second.skippedSame, refs.length);
});

test("media copy reports missing sources and conflicts, and never overwrites a different destination", async () => {
  const fx = buildShapedFixture({ seed: 4, jobs: 12 });
  const files = {};
  for (const [id, body] of Object.entries({ ...fx.media, ...fx.legacyMedia })) files[sourceMediaPath(fx.ownerKey, id)] = body;
  const st = memoryStorage(files);
  const refs = collectMediaRefs(fx.doc);
  const gone = refs[0];
  st.files.delete(sourceMediaPath(fx.ownerKey, gone.slice(6)));
  const clash = refs[1];
  st.files.set(destMediaPath(G, clash), "something else");
  const plan = await planMediaCopy({ doc: fx.doc, ownerKey: fx.ownerKey, garageId: G, storage: st });
  const summary = summarizePlan(plan);
  assert.equal(summary.missingSource, 1);
  assert.equal(summary.conflicts, 1);
  const report = await copyMedia({ items: plan, storage: st, dryRun: false });
  assert.equal(report.ok, false);
  assert.deepEqual(report.missing, [gone]);
  assert.deepEqual(report.conflicts, [clash]);
  assert.equal(st.files.get(destMediaPath(G, clash)), "something else", "ไม่เขียนทับ");
  assert.equal(report.copied, refs.length - 2);
});

test("a source that changes between plan and copy is reported, not silently copied", async () => {
  const body = "data:image/jpeg;base64," + "A".repeat(100);
  const id = sha256(body).slice(0, 20);
  const doc = { jobs: [{ id: "j", album: [`media:${id}`] }] };
  const st = memoryStorage({ [sourceMediaPath("email:o@x.test", id)]: body });
  const plan = await planMediaCopy({ doc, ownerKey: "email:o@x.test", garageId: G, storage: st });
  st.files.set(sourceMediaPath("email:o@x.test", id), body + "changed");
  const report = await copyMedia({ items: plan, storage: st, dryRun: false });
  assert.equal(report.copied, 0);
  assert.equal(report.failed.length, 1);
  assert.equal(report.ok, false);
});

test("verifyMedia compares DB rows with destination files byte for byte", async () => {
  const fx = buildShapedFixture({ seed: 5, jobs: 10 });
  const files = {};
  for (const [id, body] of Object.entries(fx.media)) files[sourceMediaPath(fx.ownerKey, id)] = body;
  const legacy = "user:legacy-sample-user";
  for (const [id, body] of Object.entries(fx.legacyMedia)) files[sourceMediaPath(legacy, id)] = body;
  const st = memoryStorage(files);
  const plan = await planMediaCopy({ doc: fx.doc, ownerKey: fx.ownerKey, legacyKeys: [legacy], garageId: G, storage: st });
  const rows = plan.map((p) => ({ legacy_ref: p.ref, storage_path: p.dest }));
  const args = { doc: fx.doc, ownerKey: fx.ownerKey, legacyKeys: [legacy], garageId: G, storage: st, dbRows: rows };
  assert.equal((await verifyMedia(args)).ok, false, "ยังไม่ได้คัดลอก");
  await copyMedia({ items: plan, storage: st, dryRun: false });
  assert.deepEqual(await verifyMedia(args), { ok: true, checked: plan.length, problems: [] });
  st.files.set(plan[0].dest, "tampered");
  const bad = await verifyMedia(args);
  assert.equal(bad.ok, false);
  assert.match(bad.problems[0], /ต่างจากต้นทาง/);
  assert.equal((await verifyMedia({ ...args, dbRows: rows.slice(1) })).ok, false);
  assert.equal((await verifyMedia({ ...args, dbRows: [...rows, { legacy_ref: "media:ghost", storage_path: `garages/${G}/media/ghost.txt` }] })).ok, false);
});

test("exportShop gathers garage.json, per-entry history files and device seats; tolerates a corrupt history file", async () => {
  const fx = buildShapedFixture({ seed: 6, jobs: 10 });
  const root = mkdtempSync(join(tmpdir(), "mt-shop-"));
  try {
    await writeShapedStorage(root, fx);
    const st = dirStorage(root);
    const month = fx.side.history[0].at.slice(0, 7);
    await st.upload(`shops/email_shaped-owner_example.test/history/${month}/zz-broken.json`, "{not json");
    const out = await exportShop({ storage: st, ownerKey: fx.ownerKey });
    assert.equal(out.doc.jobs.length, fx.doc.jobs.length);
    assert.equal(out.side.history.length, fx.side.history.length);
    assert.equal(out.side.deviceSeats.length, 2);
    assert.equal(out.skippedHistoryFiles, 1);
    await assert.rejects(exportShop({ storage: st, ownerKey: "email:nobody@example.test" }), /ไม่พบ/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("appStorage adapter wraps the app's storageDownload/storageUpload/storageList (paged list)", async () => {
  const mem = memoryStorage({ "a/1.txt": "x" });
  const calls = [];
  const wrapped = appStorage({
    storageDownload: (p) => mem.download(p),
    storageUpload: (p, b, t) => (calls.push(t), mem.upload(p, b)),
    storageList: async (prefix, limit, offset) => (offset === 0 ? Array.from({ length: 1000 }, (_, i) => `f${i}`) : ["last"]),
  });
  await wrapped.upload("a/2.txt", "y");
  assert.deepEqual(calls, ["text/plain"]);
  assert.equal(await wrapped.download("a/2.txt"), "y");
  assert.equal((await wrapped.list("a")).length, 1001);
});

test("buildMigrationSql: dry-run always rolls back; import commits only after reconcile, aborts on any mismatch", () => {
  const doc = buildShapedFixture({ seed: 1, jobs: 5 }).doc;
  const dry = buildMigrationSql({ doc, slug: "shaped-1", ownerEmail: "o@example.test", mode: "dry-run" });
  assert.match(dry, /\nbegin;\ndo \$mt[0-9a-f]{10}\$\n/);
  assert.match(dry, /reconcile_garage_json\(doc, g, side, false\)/);
  assert.match(dry, /\nrollback;\n$/);
  assert.ok(!/\ncommit;/.test(dry));
  assert.ok(!dry.includes("raise exception 'reconcile"), "dry-run reports instead of failing");
  const imp = buildMigrationSql({ doc, slug: "shaped-1", mode: "import", acceptSkips: true });
  assert.match(imp, /raise exception 'reconcile ไม่ผ่าน/);
  assert.match(imp, /reconcile_garage_json\(doc, g, side, true\)/);
  assert.match(imp, /\ncommit;\n$/);
  assert.throws(() => buildMigrationSql({ doc, slug: "x1", mode: "yolo" }), /mode/);
  assert.throws(() => buildMigrationSql({ doc, slug: "x1", schema: "public" }), /schema/);
  assert.throws(() => buildMigrationSql({ doc, slug: "x1", schema: "auprom" }), /schema/);
  assert.throws(() => buildMigrationSql({ doc, slug: "Bad Slug" }), /slug/);
  assert.throws(() => buildMigrationSql({ doc: { jobs: [] }, slug: "ok-1" }), /garage\.json/);
  // ข้อความที่มีเครื่องหมายคำพูด/ดอลลาร์ใน JSON ไม่ทำให้ SQL หลุด
  const nasty = { ...doc, shop: { ...doc.shop, name: "ร้าน ' $mt$ $$ \" ทดสอบ" } };
  const sql = buildMigrationSql({ doc: nasty, slug: "nasty-1" });
  assert.ok(sql.includes(JSON.stringify(nasty.shop.name).slice(1, -1)));
});

test("CLI: export → sql → media (dry-run, then execute) → media-verify on a copy of the storage folder", async () => {
  const root = mkdtempSync(join(tmpdir(), "mt-cli-"));
  const out = [];
  const io = { out: (t) => out.push(t), err: () => undefined };
  try {
    const fx = buildShapedFixture({ seed: 9, jobs: 25 });
    const { legacyKey } = await writeShapedStorage(root, fx);
    const snapshot = (dir) => {
      const acc = {};
      const walk = (d) => {
        for (const n of readdirSync(d)) {
          const p = join(d, n);
          if (statSync(p).isDirectory()) walk(p);
          else acc[p.slice(root.length)] = sha256(readFileSync(p, "utf8"));
        }
      };
      walk(dir);
      return acc;
    };
    const base = ["--root", root, "--owner-key", fx.ownerKey];
    assert.equal(await main(["export", ...base, "--out-doc", join(root, "doc.json"), "--out-side", join(root, "side.json")], io), 0);
    const info = JSON.parse(out.pop());
    assert.equal(info.jobs, 25);
    assert.equal(info.history, fx.side.history.length);
    out.length = 0;
    assert.equal(await main(["sql", ...base, "--slug", "cli-garage", "--owner-email", "o@example.test", "--mode", "dry-run"], io), 0);
    assert.match(out.join(""), /rollback;\n$/);
    out.length = 0;

    const before = snapshot(join(root, "shops"));
    const gid = "5f0c7a52-3b1e-4c4f-8a21-0d9e8f7a6b5c";
    const mediaArgs = ["media", ...base, "--garage-id", gid, "--legacy-key", legacyKey];
    assert.equal(await main(mediaArgs, io), 0);
    const dry = JSON.parse(out.join(""));
    out.length = 0;
    assert.equal(dry.report.dryRun, true);
    assert.equal(dry.report.copied, 0);
    assert.deepEqual(snapshot(join(root, "shops")), before, "dry-run ไม่เปลี่ยนอะไร");
    assert.equal(readdirSyncSafe(join(root, "garages")), 0);

    assert.equal(await main([...mediaArgs, "--execute", "yes"], io), 0);
    const done = JSON.parse(out.join(""));
    out.length = 0;
    assert.equal(done.report.copied, dry.plan.total);
    assert.equal(done.report.verified, dry.plan.total);
    const after = snapshot(join(root, "shops"));
    for (const [k, v] of Object.entries(before)) assert.equal(after[k], v, `ต้นทางไม่เปลี่ยน ${k}`);

    const rows = collectMediaRefs(fx.doc).map((ref) => ({ legacy_ref: ref, storage_path: destMediaPath(gid, ref) }));
    writeFileSync(join(root, "rows.json"), JSON.stringify(rows));
    assert.equal(await main(["media-verify", ...base, "--garage-id", gid, "--legacy-key", legacyKey, "--rows", join(root, "rows.json")], io), 0);
    assert.equal(JSON.parse(out.join("")).ok, true);
    out.length = 0;
    // ลบรูปปลายทางหนึ่งไฟล์ → verify ต้องล้ม (exit 1)
    rmSync(join(root, rows[0].storage_path));
    assert.equal(await main(["media-verify", ...base, "--garage-id", gid, "--legacy-key", legacyKey, "--rows", join(root, "rows.json")], io), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function readdirSyncSafe(dir) {
  try {
    return readdirSync(dir).length;
  } catch {
    return 0;
  }
}
