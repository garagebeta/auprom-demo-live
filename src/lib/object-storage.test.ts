// DEMO (auprom-demo-live): the database-backed object storage that replaces the live app's external file storage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { createObjectStorage, type QueryFn } from "./object-storage-core.ts";

async function fresh() {
  const db = new PGlite();
  await db.exec(
    readFileSync(new URL("../../migrations/0007_demo_objects.sql", import.meta.url), "utf8"),
  );
  const query = (async (text: string, params?: unknown[]) =>
    (await db.query(text, params ?? [])).rows) as QueryFn;
  return createObjectStorage(async () => query);
}

test("upload / download / stamp / remove round-trip", async () => {
  const s = await fresh();
  assert.equal(await s.storageDownload("shops/a/garage.json"), null);
  assert.equal(await s.storageStamp("shops/a/garage.json"), null);
  await s.storageUpload("shops/a/garage.json", '{"v":1}');
  assert.equal(await s.storageDownload("/shops//a/garage.json"), '{"v":1}');
  const first = await s.storageStamp("shops/a/garage.json");
  await s.storageUpload("shops/a/garage.json", '{"v":2}');
  const second = await s.storageStamp("shops/a/garage.json");
  assert.ok(first && second && first.etag !== second.etag, "etag changes with content");
  await s.storageRemove("shops/a/garage.json");
  assert.equal(await s.storageDownload("shops/a/garage.json"), null);
  await s.storageRemove("shops/a/garage.json"); // removing a missing file is fine
});

test("create refuses an existing file (locks, append-only history)", async () => {
  const s = await fresh();
  await s.storageCreate("shops/a/garage.lock", "t1", "text/plain");
  await assert.rejects(s.storageCreate("shops/a/garage.lock", "t2", "text/plain"));
  assert.equal(await s.storageDownload("shops/a/garage.lock"), "t1");
});

test("list returns direct children (files and folders) with paging, like a folder listing", async () => {
  const s = await fresh();
  for (const p of [
    "shops/a/garage.json",
    "shops/a/backups/b1.json",
    "shops/a/backups/b2.json",
    "shops/a/media/x.jpg",
    "shops/b/garage.json",
  ]) {
    await s.storageUpload(p, "x");
  }
  assert.deepEqual(await s.storageList("shops/a"), ["backups", "garage.json", "media"]);
  assert.deepEqual(await s.storageList("shops/a/"), ["backups", "garage.json", "media"]);
  assert.deepEqual(await s.storageList("shops/a/backups"), ["b1.json", "b2.json"]);
  assert.deepEqual(await s.storageList("shops/a", 1, 1), ["garage.json"]);
  assert.deepEqual(await s.storageList("shops/c"), []);
  const meta = await s.storageListMeta("shops/a/backups");
  assert.deepEqual(meta, [
    { name: "b1.json", size: 1 },
    { name: "b2.json", size: 1 },
  ]);
});
