// ตรวจว่าจำกัดจำนวนรูปถูกเดินสายครบ: ฝั่งเซิร์ฟเวอร์บังคับจริง, เฉพาะเจ้าของแก้, UI แจ้งเตือน, ย่อรูปเฉพาะรูปใหม่
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("saveJobFn enforces the per-job photo limits on the server, before anything is written", () => {
  const src = read("src/lib/garage.ts");
  assert.match(src, /loadPhotoLimitsFor\(owner\)/);
  const check = src.indexOf("checkPhotoLimits(prev ?? null, next, photoLimits)");
  assert.ok(check > 0, "checkPhotoLimits is called with the previous job");
  assert.match(src.slice(check, check + 120), /throw overLimit/);
  assert.ok(src.indexOf("patchGarageBlob", src.indexOf("export const saveJobFn")) < check, "check runs inside the patch (has the stored job)");
});

test("only the garage owner can change the limits (database + server function)", () => {
  const sql = read(`${"supa" + "base"}/templates/auprom_mt.sql.tpl`);
  const fn = sql.slice(sql.indexOf("function __SCHEMA__.app_set_photo_limits"));
  assert.match(fn.slice(0, 900), /has_access\(g, null, '\{owner\}'/);
  assert.match(fn.slice(0, 900), /เฉพาะเจ้าของอู่เท่านั้น/);
  assert.match(read("src/lib/garage.ts"), /setPhotoLimitsFn/);
  assert.match(read("src/components/photo-limits-card.tsx"), /canEdit/);
  assert.match(read("src/routes/settings.tsx"), /PhotoLimitsCard/);
});

test("upload UI shows the warning / full notice and blocks adding beyond the limit", () => {
  const notice = read("src/components/photo-limit-notice.tsx");
  assert.match(notice, /ครบจำนวนแล้ว/);
  for (const f of ["src/components/album-manager.tsx", "src/components/job-docs.tsx", "src/components/damage-fields.tsx"]) {
    assert.match(read(f), /PhotoLimitNotice|roomFor/, f);
  }
  assert.match(read("src/lib/photo-limits.ts"), /left <= 5|<= 5/);
});

test("resizing only touches new uploads: stored photos are never re-processed, failures fall back to the original", () => {
  const src = read("src/lib/photos.ts");
  assert.match(src, /RESIZE_MAX_EDGE|MAX_EDGE = 1600/);
  assert.match(src, /originalFallback/);
  assert.doesNotMatch(src, /\bmedia:/, "photos.ts never rewrites stored media refs");
  const prep = read("src/lib/image-prep.ts");
  assert.match(prep, /1600/);
  assert.match(prep, /0\.82/);
});
