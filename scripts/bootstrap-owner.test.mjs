import assert from "node:assert/strict";
import { test } from "node:test";
import { bootstrapOwner, ownerFromEnv } from "./bootstrap-owner.mjs";

const PW = "x".repeat(20);
const email = "o@example.test";
const allowed = { DEMO_OWNER_EMAIL: " O@Example.test ", DEMO_OWNER_PASSWORD: PW, DEMO_ALLOWED_EMAILS: "o@example.test" };

test("bootstrap: ไม่ตั้งอีเมล = ข้าม", () => assert.equal(ownerFromEnv({}), null));

test("bootstrap: อีเมลต้องอยู่ในรายชื่อที่อนุญาต", () => {
  assert.throws(() => ownerFromEnv({ DEMO_OWNER_EMAIL: email, DEMO_OWNER_PASSWORD: PW }), /DEMO_ALLOWED_EMAILS/);
  assert.throws(() => ownerFromEnv({ DEMO_OWNER_EMAIL: "not-an-email", DEMO_ALLOWED_EMAILS: "not-an-email" }), /ไม่ถูกต้อง/);
  assert.deepEqual(ownerFromEnv(allowed), { email, password: PW });
});

test("bootstrap: รหัสสั้นใน env ไม่ทำให้บูตล้ม ถ้ายังไม่ต้องสร้างบัญชี", () => {
  assert.deepEqual(ownerFromEnv({ ...allowed, DEMO_OWNER_PASSWORD: "short" }), { email, password: "short" });
  assert.deepEqual(ownerFromEnv({ DEMO_OWNER_EMAIL: email, DEMO_ALLOWED_EMAILS: email }), { email, password: "" });
});

function mockClient({ userId = null, accountId = null, password = null, sessions = 1 } = {}) {
  const db = { userId, accountId, password, sessions, updates: 0, sessionDeletes: 0, userInserts: 0, accountInserts: 0 };
  return {
    db,
    async query(sql, params = []) {
      if (sql.includes('from "user"')) return { rows: db.userId ? [{ id: db.userId }] : [] };
      if (sql.includes("from account")) return { rows: db.accountId ? [{ id: db.accountId, password: db.password }] : [] };
      if (sql.includes('insert into "user"')) {
        db.userInserts += 1;
        db.userId = params[0];
        return { rows: [] };
      }
      if (sql.includes("insert into account")) {
        db.accountInserts += 1;
        db.accountId = params[0];
        db.password = params[2];
        return { rows: [] };
      }
      if (sql.includes("update account set password")) {
        db.updates += 1;
        db.password = params[0];
        return { rows: [] };
      }
      if (sql.includes("delete from session")) {
        db.sessionDeletes += 1;
        db.sessions = 0;
        return { rows: [] };
      }
      throw new Error(`unexpected sql: ${sql}`);
    },
  };
}

test("bootstrap: บัญชีมีรหัสแล้ว — ไม่เขียนทับ ไม่เพิกถอน session แม้รหัสใน env ต่างหรือสั้น", async () => {
  const existed = "hash-already-set";
  for (const envPassword of [PW, "short", ""]) {
    const client = mockClient({ userId: "u1", accountId: "a1", password: existed, sessions: 2 });
    assert.equal(await bootstrapOwner(client, { email, password: envPassword }), "unchanged");
    assert.equal(client.db.password, existed);
    assert.equal(client.db.updates, 0);
    assert.equal(client.db.sessionDeletes, 0);
    assert.equal(client.db.sessions, 2);
    assert.equal(client.db.userInserts, 0);
    assert.equal(client.db.accountInserts, 0);
  }
});

test("bootstrap: สร้างบัญชีครั้งแรกต้องมีรหัสอย่างน้อย 16 ตัว", async () => {
  await assert.rejects(() => bootstrapOwner(mockClient(), { email, password: "short" }), /16/);
  await assert.rejects(() => bootstrapOwner(mockClient(), { email, password: "" }), /16/);
  const client = mockClient();
  assert.equal(await bootstrapOwner(client, { email, password: PW }), "created");
  assert.equal(client.db.userInserts, 1);
  assert.equal(client.db.accountInserts, 1);
  assert.ok(client.db.password && client.db.password !== PW);
  assert.equal(client.db.sessionDeletes, 0);
});

test("bootstrap: มีผู้ใช้แต่ยังไม่มีรหัส — ตั้งรหัสครั้งแรกได้ และไม่เพิกถอน session", async () => {
  await assert.rejects(
    () => bootstrapOwner(mockClient({ userId: "u1" }), { email, password: "short" }),
    /16/,
  );
  const noAccount = mockClient({ userId: "u1", sessions: 1 });
  assert.equal(await bootstrapOwner(noAccount, { email, password: PW }), "credential-added");
  assert.equal(noAccount.db.accountInserts, 1);
  assert.equal(noAccount.db.sessionDeletes, 0);
  const emptyPassword = mockClient({ userId: "u1", accountId: "a1", password: null, sessions: 1 });
  assert.equal(await bootstrapOwner(emptyPassword, { email, password: PW }), "credential-added");
  assert.equal(emptyPassword.db.updates, 1);
  assert.equal(emptyPassword.db.sessionDeletes, 0);
  assert.equal(emptyPassword.db.sessions, 1);
});
