import assert from "node:assert/strict";
import { test } from "node:test";
import { mediaIdOf, rejectMediaItem } from "./media-import.ts";

const body = `data:image/jpeg;base64,${"A".repeat(200)}`;

test("รูปที่ id = sha256(เนื้อหา) 20 ตัวแรก ผ่าน", () => {
  assert.equal(rejectMediaItem({ id: mediaIdOf(body), body }), null);
});
test("เนื้อหาเพี้ยน 1 ตัวอักษร → ปฏิเสธ", () => {
  assert.match(rejectMediaItem({ id: mediaIdOf(body), body: body.replace(/A$/, "B") }) ?? "", /sha256/);
});
test("ไม่ใช่รูป / id ผิดรูปแบบ / ใหญ่เกิน → ปฏิเสธ", () => {
  assert.ok(rejectMediaItem({ id: mediaIdOf("x"), body: "data:text/html,<script>" }));
  assert.ok(rejectMediaItem({ id: "../../etc", body }));
  const big = `data:image/jpeg;base64,${"A".repeat(1_700_000)}`;
  assert.ok(rejectMediaItem({ id: mediaIdOf(big), body: big }));
  assert.ok(rejectMediaItem(null));
});
