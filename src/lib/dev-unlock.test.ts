import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword } from "better-auth/crypto";
import {
  credentialPasswordMatches,
  devUnlockDecision,
  devUnlockUsesLoginPassword,
  envDevPasswordOk,
  mayUnlockWithLoginPassword,
} from "./dev-unlock.ts";

const ENV_PW = "env-dev-password-ok";
const LOGIN_PW = "owner-login-password";

test("DEV_PASSWORD ตั้งไว้: ใช้ของเดิมเท่านั้น (รหัสถูกผ่าน รหัสผิดไม่ผ่าน) ไม่ไปเทียบรหัสล็อกอิน", () => {
  assert.equal(devUnlockUsesLoginPassword({ DEV_PASSWORD: ENV_PW, MT_SCHEMA: "auprom_mt_demo", DEMO_LOCKED: "1" }), false);
  assert.equal(
    devUnlockDecision({
      devPassword: ENV_PW,
      entered: ENV_PW,
      usesLoginFallback: false,
      isPlatformAdmin: true,
      isActiveGarageOwner: true,
    }),
    "env-ok",
  );
  assert.equal(
    devUnlockDecision({
      devPassword: ENV_PW,
      entered: LOGIN_PW,
      usesLoginFallback: false,
      isPlatformAdmin: true,
      isActiveGarageOwner: true,
    }),
    "reject",
  );
  assert.equal(envDevPasswordOk(ENV_PW, ENV_PW), true);
  assert.equal(envDevPasswordOk(ENV_PW, "nope"), false);
  assert.equal(envDevPasswordOk(ENV_PW, ENV_PW + "x"), false);
});

test("โหมด DB / เว็บล็อก และไม่ได้ตั้ง DEV_PASSWORD: รหัสถูกของเจ้าของหรือแอดมินมีสิทธิ์เทียบรหัสล็อกอิน", () => {
  assert.equal(devUnlockUsesLoginPassword({ MT_SCHEMA: "auprom_mt_demo" }), true);
  assert.equal(devUnlockUsesLoginPassword({ DEMO_LOCKED: "1" }), true);
  assert.equal(devUnlockUsesLoginPassword({}), false);
  assert.equal(mayUnlockWithLoginPassword({ isPlatformAdmin: false, isActiveGarageOwner: true }), true);
  assert.equal(mayUnlockWithLoginPassword({ isPlatformAdmin: true, isActiveGarageOwner: false }), true);
  assert.equal(
    devUnlockDecision({
      devPassword: "",
      entered: LOGIN_PW,
      usesLoginFallback: true,
      isPlatformAdmin: false,
      isActiveGarageOwner: true,
    }),
    "login-eligible",
  );
});

test("ผู้ใช้ที่ไม่ใช่เจ้าของหรือแอดมิน แม้ใช้รหัสตัวเองก็ไม่ผ่าน", () => {
  assert.equal(mayUnlockWithLoginPassword({ isPlatformAdmin: false, isActiveGarageOwner: false }), false);
  assert.equal(
    devUnlockDecision({
      devPassword: "",
      entered: LOGIN_PW,
      usesLoginFallback: true,
      isPlatformAdmin: false,
      isActiveGarageOwner: false,
    }),
    "reject",
  );
});

test("รหัสล็อกอิน Better Auth: รหัสถูกผ่าน รหัสผิดไม่ผ่าน และไม่มี hash แล้วไม่ผ่าน", async () => {
  const hash = await hashPassword(LOGIN_PW);
  assert.equal(await credentialPasswordMatches(hash, LOGIN_PW), true);
  assert.equal(await credentialPasswordMatches(hash, "wrong-password"), false);
  assert.equal(await credentialPasswordMatches(null, LOGIN_PW), false);
  assert.equal(await credentialPasswordMatches(hash, ""), false);
});
