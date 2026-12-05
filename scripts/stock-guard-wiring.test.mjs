// Wiring check for the server-side stock guard (garage-cloud.server.ts cannot be imported under plain node:
// it needs the app's server runtime). The behaviour of the guard itself is covered in src/lib/tenant/tenant.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/lib/garage-cloud.server.ts", import.meta.url), "utf8");
const fnBody = (name) => {
  const start = src.indexOf(name);
  assert.ok(start >= 0, `${name} not found`);
  const next = src.indexOf("\nexport ", start + 10);
  return src.slice(start, next < 0 ? undefined : next);
};

test("every write goes through writeBlob, and writeBlob keeps the stored stock for users without stock rights", () => {
  const w = fnBody("async function writeBlob(");
  assert.match(w, /keepStoredStock\(\s*extracted\.blob\.shop,\s*existing\?\.shop,\s*stockAccessOf\(owner\)\s*\)/);
  assert.match(w, /shop: emptyShop\(stockSafeShop\)/);
  // no other place builds a stored blob
  assert.equal((src.match(/storageUpload\(path, JSON\.stringify\(next\)\)/g) ?? []).length, 1);
  assert.equal((src.match(/garageObjectPath\(owner\.ownerKey\), JSON/g) ?? []).length, 0);
});

test("every read that leaves the server is redacted; internal read-modify-write uses the raw copy", () => {
  assert.match(fnBody("export async function loadGarageBlob("), /blobForOwner\(owner, blob\)/);
  assert.match(fnBody("export async function loadGarageBackup("), /blobForOwner\(owner, await loadGarageBackupRaw/);
  assert.match(fnBody("export async function restoreGarageBackup("), /blobForOwner\(owner, await writeBlob/);
  assert.match(fnBody("export async function patchGarageBlob("), /blobForOwner\(owner, await writeBlob/);
  // the raw loaders are not exported
  assert.doesNotMatch(src, /export (async )?function (loadGarageBlobRaw|loadGarageBackupRaw)/);
  // nothing outside this file reads the blob without the guard
  const others = ["garage.ts", "dev.server.ts", "drive.server.ts"].map((f) =>
    readFileSync(new URL(`../src/lib/${f}`, import.meta.url), "utf8"),
  );
  for (const code of others) assert.doesNotMatch(code, /loadGarageBlobRaw|loadGarageBackupRaw/);
});

test("media and backups live under the per-garage folder for multi-garage keys", () => {
  assert.match(src, /storageFolderFor\(ownerKey,/);
  assert.match(src, /`\$\{shopFolder\(ownerKey\)\}\/media\/\$\{pathSafe\(id\)\}\.txt`/);
  assert.match(src, /`\$\{shopFolder\(ownerKey\)\}\/backups\.json`/);
});

test("garage creation is reachable only through the platform-admin check", () => {
  const admin = readFileSync(new URL("../src/lib/tenant-admin.server.ts", import.meta.url), "utf8");
  const create = admin.slice(admin.indexOf("export async function createGarage("));
  const firstAssert = create.indexOf("assertPlatformAdmin(");
  const firstWrite = create.indexOf("storageCreate(");
  assert.ok(firstAssert > 0 && firstWrite > firstAssert, "assertPlatformAdmin must run before anything is written");
  const fns = readFileSync(new URL("../src/lib/tenant-fns.ts", import.meta.url), "utf8");
  assert.equal((fns.match(/createGarage\(/g) ?? []).length, 1);
});

test("the app's redirect to the garage picker matches the server's refusal messages", () => {
  const tenant = readFileSync(new URL("../src/lib/tenant/tenant.ts", import.meta.url), "utf8");
  const store = readFileSync(new URL("../src/lib/store.ts", import.meta.url), "utf8");
  for (const phrase of ["กรุณาเลือกอู่ก่อน", "ไม่มีสิทธิ์ในอู่ที่เลือก"]) {
    assert.ok(tenant.includes(phrase), `server message missing: ${phrase}`);
    assert.ok(store.includes(phrase), `store does not recognise: ${phrase}`);
  }
});
