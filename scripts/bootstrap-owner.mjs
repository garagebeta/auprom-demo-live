#!/usr/bin/env node
// DEMO (เว็บล็อก): สร้างบัญชีเข้าสู่ระบบของเจ้าของจาก ENV เฉพาะครั้งแรก (บัญชียังไม่มี) ก่อนเปิดเซิร์ฟเวอร์ — ไม่มีการสมัครผ่านหน้าเว็บ
//   DEMO_OWNER_EMAIL ต้องตั้งและอยู่ใน DEMO_ALLOWED_EMAILS
//   DEMO_OWNER_PASSWORD ใช้เฉพาะตอนสร้างบัญชีครั้งแรก (ยาวอย่างน้อย 16 ตัว)
//   ถ้าบัญชีมีอยู่แล้วและมีรหัสแล้ว จะไม่เขียนทับรหัสและไม่เพิกถอน session (รหัสที่เจ้าของเปลี่ยนเองคงอยู่หลังรีสตาร์ต/deploy)
//   ไม่พิมพ์รหัสผ่านใด ๆ
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { pgConnectOptions } from "./pg-ssl.mjs";
import { hashPassword } from "better-auth/crypto";

export function ownerFromEnv(env) {
  const email = env.DEMO_OWNER_EMAIL?.trim().toLowerCase();
  const password = env.DEMO_OWNER_PASSWORD ?? "";
  if (!email) return null;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("DEMO_OWNER_EMAIL ไม่ถูกต้อง");
  const allowed = (env.DEMO_ALLOWED_EMAILS ?? "").split(/[,\s]+/).map((e) => e.trim().toLowerCase());
  if (!allowed.includes(email)) throw new Error("DEMO_OWNER_EMAIL ต้องอยู่ใน DEMO_ALLOWED_EMAILS");
  return { email, password };
}

function assertCreatePassword(password) {
  if ((password ?? "").length < 16) {
    throw new Error("DEMO_OWNER_PASSWORD ต้องยาวอย่างน้อย 16 ตัวเมื่อสร้างบัญชีเจ้าของครั้งแรก");
  }
}

export async function bootstrapOwner(client, owner) {
  const users = await client.query('select id from "user" where email = $1', [owner.email]);
  let userId = users.rows[0]?.id;
  if (userId) {
    const acc = await client.query(`select id, password from account where "userId" = $1 and "providerId" = 'credential'`, [userId]);
    const row = acc.rows[0];
    if (row?.password) return "unchanged";
    assertCreatePassword(owner.password);
    const hash = await hashPassword(owner.password);
    if (row) {
      await client.query('update account set password = $1, "updatedAt" = now() where id = $2', [hash, row.id]);
      return "credential-added";
    }
    await client.query(
      `insert into account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") values ($1, $2, 'credential', $2, $3, now(), now())`,
      [randomUUID().replace(/-/g, ""), userId, hash],
    );
    return "credential-added";
  }
  assertCreatePassword(owner.password);
  const hash = await hashPassword(owner.password);
  userId = randomUUID().replace(/-/g, "");
  await client.query(
    'insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ($1, $2, $3, true, now(), now())',
    [userId, owner.email.split("@")[0], owner.email],
  );
  await client.query(
    `insert into account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") values ($1, $2, 'credential', $2, $3, now(), now())`,
    [randomUUID().replace(/-/g, ""), userId, hash],
  );
  return "created";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const owner = ownerFromEnv(process.env);
  if (!owner) {
    console.log("[bootstrap] DEMO_OWNER_EMAIL ไม่ได้ตั้ง — ข้าม");
  } else {
    const client = new pg.Client(pgConnectOptions(process.env.DATABASE_URL, { connectionTimeoutMillis: 20_000 }));
    await client.connect();
    try {
      console.log(`[bootstrap] บัญชีเจ้าของ: ${await bootstrapOwner(client, owner)}`);
    } finally {
      await client.end();
    }
  }
}
