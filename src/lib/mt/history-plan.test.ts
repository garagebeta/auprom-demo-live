import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_HISTORY_PER_SAVE, monthRangeBangkok, planHistoryEntries } from "./history-plan.ts";

type J = { id: string; notes: string; n?: number };
const build = {
  changed: (prev: J, next: J) => (prev.notes === next.notes ? null : `edit:${next.id}:${prev.notes}>${next.notes}`),
  created: (job: J) => `create:${job.id}`,
  deleted: (job: J) => `delete:${job.id}`,
};

test("ไม่มีอะไรเปลี่ยน → ไม่มีรายการ", () => {
  const jobs: J[] = [{ id: "a", notes: "x" }, { id: "b", notes: "y" }];
  assert.deepEqual(planHistoryEntries(jobs, jobs.map((j) => ({ ...j })), build), { entries: [], skipped: 0 });
});

test("แก้ใบเดียว → 1 รายการ แก้/สร้าง/ลบ ครบทั้งสามแบบ", () => {
  const before: J[] = [{ id: "a", notes: "x" }, { id: "b", notes: "y" }, { id: "c", notes: "z" }];
  const after: J[] = [{ id: "a", notes: "x2" }, { id: "b", notes: "y" }, { id: "d", notes: "new" }];
  const { entries } = planHistoryEntries(before, after, build);
  assert.deepEqual(entries.sort(), ["create:d", "delete:c", "edit:a:x>x2"]);
});

test("ลำดับ key ต่างกันแต่ค่าเท่ากัน ไม่นับว่าเปลี่ยน", () => {
  const { entries } = planHistoryEntries([{ id: "a", notes: "x", n: 1 }], [{ n: 1, notes: "x", id: "a" }], build);
  assert.deepEqual(entries, []);
});

test("แก้เฉพาะฟิลด์ที่ประวัติไม่ติดตาม (changed คืน null) → ไม่เขียน", () => {
  const { entries } = planHistoryEntries([{ id: "a", notes: "x", n: 1 }], [{ id: "a", notes: "x", n: 2 }], build);
  assert.deepEqual(entries, []);
});

test("จำกัดจำนวนรายการต่อการบันทึก และนับที่ข้าม", () => {
  const next: J[] = Array.from({ length: MAX_HISTORY_PER_SAVE + 25 }, (_, i) => ({ id: `j${i}`, notes: "" }));
  const { entries, skipped } = planHistoryEntries([], next, build);
  assert.equal(entries.length, MAX_HISTORY_PER_SAVE);
  assert.equal(skipped, 25);
});

test("ช่วงเดือนตามเวลาไทย (UTC+7)", () => {
  assert.deepEqual(monthRangeBangkok("2026-12"), { from: "2026-11-30T17:00:00.000Z", to: "2026-12-31T17:00:00.000Z" });
  assert.deepEqual(monthRangeBangkok("2026-01"), { from: "2025-12-31T17:00:00.000Z", to: "2026-01-31T17:00:00.000Z" });
  assert.equal(monthRangeBangkok("2026-13"), null);
  assert.equal(monthRangeBangkok("x"), null);
});
