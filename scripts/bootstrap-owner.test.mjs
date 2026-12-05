import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerFromEnv } from "./bootstrap-owner.mjs";

const PW = "x".repeat(20);
test("bootstrap: ไม่ตั้งอีเมล = ข้าม", () => assert.equal(ownerFromEnv({}), null));
test("bootstrap: อีเมลต้องอยู่ในรายชื่อที่อนุญาต และรหัสผ่านยาวพอ", () => {
  assert.throws(() => ownerFromEnv({ DEMO_OWNER_EMAIL: "o@example.test", DEMO_OWNER_PASSWORD: PW }), /DEMO_ALLOWED_EMAILS/);
  assert.throws(
    () => ownerFromEnv({ DEMO_OWNER_EMAIL: "o@example.test", DEMO_OWNER_PASSWORD: "short", DEMO_ALLOWED_EMAILS: "o@example.test" }),
    /16/,
  );
  assert.deepEqual(ownerFromEnv({ DEMO_OWNER_EMAIL: " O@Example.test ", DEMO_OWNER_PASSWORD: PW, DEMO_ALLOWED_EMAILS: "o@example.test" }), {
    email: "o@example.test",
    password: PW,
  });
});
