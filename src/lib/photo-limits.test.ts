import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PHOTO_LIMITS,
  checkPhotoLimits,
  damagePhotoCount,
  docPhotoCount,
  limitMessage,
  limitState,
  normalizeLimits,
  roomFor,
} from "./photo-limits.ts";

const refs = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `media:${prefix}${i}`);
const docs = (n: number) => Array.from({ length: n }, (_, i) => ({ mime: "image/jpeg", dataUrl: `media:d${i}` }));

test("defaults are 20 documents / 40 damage per job", () => {
  assert.deepEqual(DEFAULT_PHOTO_LIMITS, { doc: 20, damage: 40 });
  assert.deepEqual(normalizeLimits(undefined), { doc: 20, damage: 40 });
  assert.deepEqual(normalizeLimits({ doc: 0, damage: "x" }), { doc: 20, damage: 40 });
  assert.deepEqual(normalizeLimits({ doc: 25, damage: 60 }), { doc: 25, damage: 60 });
});

test("counting is per job: damage = before+after+per-item, documents = image docs + parts documents; PDFs and duplicates do not count", () => {
  const job = {
    album: refs("a", 3),
    afterAlbum: refs("b", 2),
    damages: [{ photos: refs("c", 2) }, { photos: ["media:a0"] }],
    partsAlbum: refs("p", 4),
    docs: [...docs(3), { mime: "application/pdf", dataUrl: "data:application/pdf;base64,AAAA" }],
  };
  assert.equal(damagePhotoCount(job), 7);
  assert.equal(docPhotoCount(job), 7);
});

test("warning at 5 or fewer left, full message at the limit", () => {
  assert.equal(limitState(10, 20).level, "ok");
  assert.equal(limitState(15, 20).level, "warn");
  assert.equal(limitState(15, 20).left, 5);
  assert.equal(limitState(19, 20).left, 1);
  assert.equal(limitState(20, 20).level, "full");
  assert.match(limitMessage("doc", limitState(20, 20)), /ครบจำนวนแล้ว/);
  assert.match(limitMessage("damage", limitState(37, 40)), /เหลืออีก 3 รูป/);
  assert.equal(limitMessage("damage", limitState(1, 40)), "");
  assert.equal(roomFor(38, 40), 2);
  assert.equal(roomFor(45, 40), 0);
});

test("server check: adding past the limit is refused, up to the limit is fine", () => {
  const limits = { doc: 20, damage: 40 };
  const at39 = { album: refs("a", 39) };
  assert.equal(checkPhotoLimits(at39, { album: refs("a", 40) }, limits), null);
  const err = checkPhotoLimits({ album: refs("a", 40) }, { album: refs("a", 41) }, limits);
  assert.ok(err);
  assert.equal(err.group, "damage");
  assert.match(err.message, /ครบจำนวนแล้ว/);
  assert.ok(checkPhotoLimits(null, { album: refs("a", 41) }, limits), "a new job is checked against zero");
  assert.ok(checkPhotoLimits({ docs: docs(20) }, { docs: docs(21) }, limits));
  assert.equal(checkPhotoLimits({ docs: docs(19) }, { docs: docs(20) }, limits), null);
});

test("an existing job already over the limit keeps every photo and can still be saved without adding", () => {
  const limits = { doc: 20, damage: 40 };
  const big = { album: refs("a", 55), docs: docs(25) };
  assert.equal(checkPhotoLimits(big, big, limits), null);
  assert.equal(checkPhotoLimits(big, { ...big, album: refs("a", 50) }, limits), null, "removing is allowed");
  assert.ok(checkPhotoLimits(big, { ...big, album: refs("a", 56) }, limits), "adding is refused");
  assert.equal(damagePhotoCount(big), 55, "nothing hidden");
  assert.equal(limitState(55, 40).level, "over");
  assert.equal(limitState(55, 40).left, 0);
});

test("limits are per garage: raising the limit lets the same save through", () => {
  const prev = { album: refs("a", 40) };
  const next = { album: refs("a", 41) };
  assert.ok(checkPhotoLimits(prev, next, { doc: 20, damage: 40 }));
  assert.equal(checkPhotoLimits(prev, next, { doc: 20, damage: 60 }), null);
});
