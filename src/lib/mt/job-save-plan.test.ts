import { test } from "node:test";
import assert from "node:assert/strict";
import { planJobOnlySave, stableJson } from "./job-save-plan.ts";

const base = {
  shop: { name: "อู่ทดสอบ", stockItems: [] },
  customers: [{ id: "c1", name: "ก" }],
  blacklist: [],
  jobs: [
    { id: "j1", notes: "a", album: ["media:1"] },
    { id: "j2", notes: "b" },
  ],
};

test("ไม่สนลำดับ key และข้าม undefined", () => {
  assert.equal(stableJson({ b: 1, a: { d: 2, c: undefined } }), stableJson({ a: { d: 2 }, b: 1 }));
});

test("แก้ใบเดียว → บันทึกเฉพาะใบนั้น", () => {
  const next = { ...base, jobs: [{ ...base.jobs[0], notes: "แก้" }, base.jobs[1]] };
  assert.deepEqual(
    planJobOnlySave(base, next, base.shop, next.shop)?.map((j) => j.id),
    ["j1"],
  );
});
test("ใบใหม่ → บันทึกใบใหม่", () => {
  const next = { ...base, jobs: [...base.jobs, { id: "j3", notes: "ใหม่" }] };
  assert.deepEqual(
    planJobOnlySave(base, next, base.shop, next.shop)?.map((j) => j.id),
    ["j3"],
  );
});
test("ลำดับ key ต่างแต่ค่าเท่ากัน → ไม่มีอะไรต้องบันทึก", () => {
  const next = { ...base, jobs: [{ album: ["media:1"], notes: "a", id: "j1" }, base.jobs[1]] };
  assert.deepEqual(
    planJobOnlySave(base, next, base.shop, { stockItems: [], name: "อู่ทดสอบ" }),
    [],
  );
});
test("ลบใบงาน → ต้องบันทึกทั้งอู่ (null)", () => {
  const next = { ...base, jobs: [base.jobs[0]] };
  assert.equal(planJobOnlySave(base, next, base.shop, next.shop), null);
});
test("แก้ตั้งค่าอู่ / ลูกค้า / บัญชีดำ → ทั้งอู่ (null)", () => {
  assert.equal(planJobOnlySave(base, base, base.shop, { ...base.shop, name: "ใหม่" }), null);
  assert.equal(planJobOnlySave(base, { ...base, customers: [] }, base.shop, base.shop), null);
  assert.equal(
    planJobOnlySave(base, { ...base, blacklist: [{ id: "x" }] }, base.shop, base.shop),
    null,
  );
});
test("id ซ้ำ หรือไม่มีข้อมูลเดิม → ทั้งอู่ (null)", () => {
  assert.equal(
    planJobOnlySave(base, { ...base, jobs: [...base.jobs, base.jobs[0]] }, base.shop, base.shop),
    null,
  );
  assert.equal(planJobOnlySave(null, base, base.shop, base.shop), null);
});
