import assert from "node:assert/strict";
import { test } from "node:test";
import { authSubFor, claimsFor, mtConfigFrom, q } from "./mt-config.ts";
import { demoLockFrom, emailAllowed, publicLoginExtras } from "../demo-lock.ts";

test("MT_SCHEMA: ปิดเมื่อไม่ตั้ง ; อนุญาตเฉพาะ auprom_mt_<ชื่อ> ; ห้าม schema จริง/ของคนอื่น", () => {
  assert.equal(mtConfigFrom({}), null);
  assert.deepEqual(mtConfigFrom({ MT_SCHEMA: "auprom_mt_demo" }), { schema: "auprom_mt_demo", role: "auprom_demo_rls" });
  for (const bad of ["auprom_mt", "public", "auprom", "auprom_dev", "auth", "storage", "auprom_mt_demo;drop", "AUPROM_MT_X"]) {
    assert.throws(() => mtConfigFrom({ MT_SCHEMA: bad }), /ไม่อนุญาต/, bad);
  }
  for (const role of ["postgres", "authenticated", "authenticator", "anon", "x;y"]) {
    assert.throws(() => mtConfigFrom({ MT_SCHEMA: "auprom_mt_demo", MT_RLS_ROLE: role }), /ไม่อนุญาต/, role);
  }
});

test("authSubFor: uuid คงที่ต่อผู้ใช้ ต่างกันระหว่างผู้ใช้ และเป็นรูปแบบ uuid", () => {
  const a = authSubFor("user-a");
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(authSubFor("user-a"), a);
  assert.notEqual(authSubFor("user-b"), a);
  assert.throws(() => authSubFor(""));
  assert.equal(JSON.parse(claimsFor("user-a", "x@y.z")).sub, a);
});

test("q(): ใส่ชื่อ identifier ได้เฉพาะชื่อปลอดภัย", () => {
  assert.equal(q("auprom_mt_demo"), '"auprom_mt_demo"');
  assert.throws(() => q('a"; drop'));
});

test("ล็อกเว็บ: โหมดฐานข้อมูลล็อกเสมอ ; รายชื่อว่าง = ไม่มีใครเข้า ; ไม่สนตัวพิมพ์", () => {
  const off = demoLockFrom({});
  assert.equal(off.locked, false);
  assert.equal(emailAllowed(off, "anyone@x.y"), true);
  const mt = demoLockFrom({ MT_SCHEMA: "auprom_mt_demo" });
  assert.equal(mt.locked, true);
  assert.equal(emailAllowed(mt, "owner@example.test"), false);
  const lock = demoLockFrom({ DEMO_LOCKED: "1", DEMO_ALLOWED_EMAILS: " Owner@Example.test, admin@example.test ,bad" });
  assert.deepEqual(lock.allowed, ["owner@example.test", "admin@example.test"]);
  assert.equal(emailAllowed(lock, "OWNER@example.test"), true);
  assert.equal(emailAllowed(lock, "other@example.test"), false);
  assert.equal(emailAllowed(lock, ""), false);
  assert.equal(emailAllowed(lock, null), false);
});

test("หน้าเข้าสู่ระบบ: โหมดล็อกซ่อนปุ่ม Google/X และลิงก์สมัคร ; โหมดปกติแสดง", () => {
  assert.deepEqual(publicLoginExtras(demoLockFrom({})), { social: true, signup: true });
  assert.deepEqual(publicLoginExtras(demoLockFrom({ DEMO_LOCKED: "1" })), { social: false, signup: false });
  assert.deepEqual(publicLoginExtras(demoLockFrom({ MT_SCHEMA: "auprom_mt_demo" })), { social: false, signup: false });
});
