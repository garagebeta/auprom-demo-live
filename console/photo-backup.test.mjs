// ทดสอบสำรองรูปแบบเพิ่มทีละส่วนกับ Postgres ชั่วคราวบนเครื่อง (ไม่มี Postgres ในเครื่อง = ข้ามการทดสอบ)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { photoStats, restorePhotos, runPhotoBackup, wipePhotoBackups } from "./photo-backup.mjs";

const root = new URL("..", import.meta.url).pathname;

function findPgBin() {
  const cands = [process.env.PGBIN, ...["/usr/lib/postgresql"].flatMap((d) => (existsSync(d) ? readdirSync(d).map((v) => join(d, v, "bin")) : []))];
  const wk = "/workspace";
  if (existsSync(wk)) {
    for (const a of readdirSync(wk)) {
      const base = join(wk, a, "pgsql");
      if (existsSync(base)) for (const v of readdirSync(base)) cands.push(join(base, v, "bin"));
    }
  }
  const which = spawnSync("sh", ["-c", "command -v initdb"], { encoding: "utf8" }).stdout.trim();
  if (which) cands.push(join(which, ".."));
  return cands.filter(Boolean).find((d) => existsSync(join(d, "initdb")));
}

const PGBIN = findPgBin();
let tmp, pool, sockPort;
const G = randomUUID();
const OTHER = randomUUID();

const jpegText = (n, seed = "") => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(n), Buffer.from(seed)]).toString("base64")}`;
const idOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 20);

async function putPhoto(garage, text) {
  const id = idOf(text);
  await pool.query(
    "insert into demo_objects (path, body, content_type, etag, updated_at) values ($1, $2, 'text/plain', $3, now()) on conflict (path) do nothing",
    [`garages/${garage}/media/${id}.txt`, text, createHash("sha256").update(text).digest("hex").slice(0, 32)],
  );
  return id;
}
const hasPhoto = async (garage, id) => (await pool.query("select 1 from demo_objects where path = $1", [`garages/${garage}/media/${id}.txt`])).rowCount === 1;
const bodyOf = async (garage, id) => (await pool.query("select body from demo_objects where path = $1", [`garages/${garage}/media/${id}.txt`])).rows[0]?.body;
const blobBytes = async (garage = G) => Number((await pool.query("select coalesce(sum(size),0) b from console_media_blobs where garage_id = $1", [garage])).rows[0].b);
const blobCount = async (garage = G) => Number((await pool.query("select count(*) c from console_media_blobs where garage_id = $1", [garage])).rows[0].c);

async function backup(refs, previous = [], snapshot = randomUUID()) {
  // previous = ชุดสำรองก่อนหน้าที่ยังเก็บไว้ ; ชุดใหม่ถูกเก็บเสมอ
  await runPhotoBackup(pool, { garageId: G, snapshotId: snapshot, refs, keep: [...previous, snapshot] });
  const st = await photoStats(pool, G);
  return { snapshot, row: st.bySnapshot.get(snapshot), store: st };
}

before(async () => {
  if (!PGBIN) return;
  tmp = mkdtempSync(join(tmpdir(), "pb-test-"));
  sockPort = 55000 + Math.floor(Math.random() * 900);
  execFileSync(join(PGBIN, "initdb"), ["-D", join(tmp, "data"), "-U", "postgres", "--auth-local=trust"], { stdio: "ignore" });
  execFileSync(join(PGBIN, "pg_ctl"), ["-D", join(tmp, "data"), "-o", `-p ${sockPort} -k ${tmp} -c listen_addresses=`, "-l", join(tmp, "pg.log"), "start", "-w"], { stdio: "ignore" });
  pool = new pg.Pool({ host: tmp, port: sockPort, user: "postgres", database: "postgres", max: 3 });
  for (const f of ["0007_demo_objects.sql", "0008_console_photo_backup.sql"]) await pool.query(readFileSync(join(root, "migrations", f), "utf8"));
});

after(async () => {
  if (!PGBIN) return;
  await pool?.end();
  try {
    execFileSync(join(PGBIN, "pg_ctl"), ["-D", join(tmp, "data"), "stop", "-m", "immediate"], { stdio: "ignore" });
  } catch {
    /* already stopped */
  }
  rmSync(tmp, { recursive: true, force: true });
});

const opts = { skip: PGBIN ? false : "ไม่พบ Postgres บนเครื่อง (ตั้ง PGBIN เพื่อรัน)" };

test("first backup stores each photo once; a second backup with no new photos adds ~0 bytes", opts, async () => {
  const ids = [];
  for (let i = 0; i < 6; i += 1) ids.push(await putPhoto(G, jpegText(40_000 + i * 1000)));
  const a = await backup(ids);
  assert.equal(a.row.status, "done");
  assert.equal(a.row.refs, 6);
  assert.equal(a.row.newFiles, 6);
  assert.equal(a.row.reusedFiles, 0);
  assert.ok(a.row.newBytes > 240_000, "stored bytes are counted");
  const before = { files: await blobCount(), bytes: await blobBytes() };
  assert.equal(before.files, 6);
  const b = await backup(ids, [a.snapshot]);
  assert.equal(b.row.newFiles, 0);
  assert.equal(b.row.newBytes, 0, "no new photos → adds 0 bytes");
  assert.equal(b.row.reusedFiles, 6);
  assert.equal(await blobCount(), 6);
  assert.equal(await blobBytes(), before.bytes, "photo store did not grow");
  // รอบที่สามมีรูปใหม่ 1 รูป → เพิ่มเฉพาะรูปนั้น
  const fresh = await putPhoto(G, jpegText(50_000));
  const c = await backup([...ids, fresh], [a.snapshot, b.snapshot]);
  assert.equal(c.row.newFiles, 1);
  assert.equal(c.row.reusedFiles, 6);
  assert.equal(await blobCount(), 7);
  assert.ok(c.row.newBytes > 45_000 && c.row.newBytes < 55_000);
});

test("stored size is the decoded size (smaller than the base64 text) and bytes round-trip exactly", opts, async () => {
  const g = randomUUID();
  const text = jpegText(30_000);
  const id = await putPhoto(g, text);
  const snap = randomUUID();
  await runPhotoBackup(pool, { garageId: g, snapshotId: snap, refs: [id], keep: [snap] });
  const size = Number((await pool.query("select size from console_media_blobs where garage_id = $1", [g])).rows[0].size);
  assert.ok(size < text.length * 0.8, `size ${size} < text ${text.length}`);
  await pool.query("delete from demo_objects where path = $1", [`garages/${g}/media/${id}.txt`]);
  const r = await restorePhotos(pool, g, snap);
  assert.equal(r.restored, 1);
  assert.equal(await bodyOf(g, id), text, "restored text is byte-identical, so the file name (sha256) still matches");
  assert.equal(idOf(await bodyOf(g, id)), id);
});

test("restore after a photo was removed brings it back; photos still present are not touched", opts, async () => {
  const ids = [];
  for (let i = 0; i < 4; i += 1) ids.push(await putPhoto(G, jpegText(20_000 + i, `r${i}`)));
  const s = await backup(ids);
  const keepText = await bodyOf(G, ids[3]);
  const lostText = await bodyOf(G, ids[1]);
  await pool.query("delete from demo_objects where path = any($1)", [[ids[0], ids[1]].map((i) => `garages/${G}/media/${i}.txt`)]);
  assert.equal(await hasPhoto(G, ids[1]), false);
  const r = await restorePhotos(pool, G, s.snapshot);
  assert.equal(r.hasBackup, true);
  assert.equal(r.restored, 2);
  assert.equal(r.alreadyPresent, 2);
  assert.equal(await hasPhoto(G, ids[0]), true);
  assert.equal(await bodyOf(G, ids[1]), lostText);
  assert.equal(await bodyOf(G, ids[3]), keepText);
  const again = await restorePhotos(pool, G, s.snapshot);
  assert.equal(again.restored, 0, "restoring twice is harmless");
});

test("pruning an old backup never deletes a photo another remaining backup still references", opts, async () => {
  const g = randomUUID();
  const a = await (async () => {
    const t = [jpegText(10_000, "A"), jpegText(10_000, "B"), jpegText(10_000, "C")];
    const ids = [];
    for (const x of t) {
      await putPhoto(g, x);
      ids.push(idOf(x));
    }
    return ids;
  })();
  const [pa, pb, pc] = a;
  const s1 = randomUUID();
  const s2 = randomUUID();
  const run = (snapshotId, refs, keep) => runPhotoBackup(pool, { garageId: g, snapshotId, refs, keep });
  await run(s1, [pa, pb], [s1]);
  await run(s2, [pb, pc], [s1, s2]);
  const count = async () => Number((await pool.query("select count(*) c from console_media_blobs where garage_id = $1", [g])).rows[0].c);
  const has = async (h) => (await pool.query("select 1 from console_media_blobs where garage_id = $1 and hash = $2", [g, h])).rowCount === 1;
  assert.equal(await count(), 3);
  // ตัด s1 ทิ้ง (เหลือ s2): pa ไม่มีใครอ้างอิง → ลบ ; pb ใช้ร่วมกับ s2 → ต้องอยู่ ; pc อยู่
  const gc = (await pool.query("select * from console_gc_media($1, $2::uuid[])", [g, [s2]])).rows[0];
  assert.equal(gc.dropped_files, 1);
  assert.equal(await has(pa), false, "only-referenced-by-pruned photo is removed");
  assert.equal(await has(pb), true, "shared photo is kept");
  assert.equal(await has(pc), true);
  assert.equal((await pool.query("select count(*) c from console_snapshot_media where garage_id = $1 and snapshot_id = $2", [g, s1])).rows[0].c, "0");
  // s2 ยังกู้ครบ
  await pool.query("delete from demo_objects where path like $1", [`garages/${g}/media/%`]);
  const r = await restorePhotos(pool, g, s2);
  assert.equal(r.restored, 2);
  // ตัด s2 ด้วย → ไม่เหลือรูปในที่เก็บ
  await pool.query("select * from console_gc_media($1, $2::uuid[])", [g, []]);
  assert.equal(await count(), 0);
});

test("a photo missing from storage at backup time is counted, not fatal; restore needs a finished photo backup", opts, async () => {
  const have = await putPhoto(G, jpegText(5_000, "m1"));
  const gone = idOf(jpegText(5_000, "never-stored"));
  const s = await backup([have, gone]);
  assert.equal(s.row.status, "done");
  assert.equal(s.row.missing, 1);
  assert.equal(s.row.refs, 2);
  const none = await restorePhotos(pool, G, randomUUID());
  assert.equal(none.hasBackup, false, "a backup made before photo backups existed restores data only");
  const stuck = randomUUID();
  await pool.query("insert into console_photo_backups (garage_id, snapshot_id, status) values ($1, $2, 'failed')", [G, stuck]);
  await assert.rejects(() => restorePhotos(pool, G, stuck), /ยังไม่เสร็จ/);
});

test("non-canonical base64 is stored as text and still restores byte-for-byte", opts, async () => {
  const raw = Buffer.concat([Buffer.from([0xff, 0xd8]), randomBytes(500)]).toString("base64");
  const text = `data:image/jpeg;base64,${raw.slice(0, 100)}\n${raw.slice(100)}`;
  const id = await putPhoto(G, text);
  const s = await backup([id]);
  assert.equal(s.row.status, "done");
  assert.equal((await pool.query("select (text_body is not null) t from console_media_blobs where garage_id=$1 and hash=$2", [G, id])).rows[0].t, true);
  await pool.query("delete from demo_objects where path = $1", [`garages/${G}/media/${id}.txt`]);
  await restorePhotos(pool, G, s.snapshot);
  assert.equal(await bodyOf(G, id), text);
});

test("garages are isolated: another garage's photos are never stored or restored, and deleting a garage wipes only its backups", opts, async () => {
  const foreign = await putPhoto(OTHER, jpegText(5_000, "other"));
  const s = await backup([foreign]); // อ้างรหัสรูปของอู่อื่น → หาไม่พบในโฟลเดอร์อู่นี้
  assert.equal(s.row.missing, 1);
  assert.equal(await blobCount(OTHER), 0);
  const o = randomUUID();
  await runPhotoBackup(pool, { garageId: OTHER, snapshotId: o, refs: [foreign], keep: [o] });
  assert.equal(await blobCount(OTHER), 1);
  const g0 = await blobCount(G);
  await wipePhotoBackups(pool, OTHER);
  assert.equal(await blobCount(OTHER), 0);
  assert.equal(await blobCount(G), g0);
});
