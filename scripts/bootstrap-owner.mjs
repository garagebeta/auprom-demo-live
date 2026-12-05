#!/usr/bin/env node
// DEMO (เว็บล็อก): สร้าง/อัปเดตบัญชีเข้าสู่ระบบของเจ้าของจาก ENV ก่อนเปิดเซิร์ฟเวอร์ — ไม่มีการสมัครผ่านหน้าเว็บ
//   DEMO_OWNER_EMAIL + DEMO_OWNER_PASSWORD (ตั้งใน Render เท่านั้น ไม่อยู่ใน repo) ; ไม่พิมพ์รหัสผ่านใด ๆ
//   อีเมลต้องอยู่ใน DEMO_ALLOWED_EMAILS ด้วย
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { pgConnectOptions } from "./pg-ssl.mjs";
import { hashPassword, verifyPassword } from "better-auth/crypto";

export function ownerFromEnv(env) {
  const email = env.DEMO_OWNER_EMAIL?.trim().toLowerCase();
  const password = env.DEMO_OWNER_PASSWORD ?? "";
  if (!email) return null;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("DEMO_OWNER_EMAIL ไม่ถูกต้อง");
  const allowed = (env.DEMO_ALLOWED_EMAILS ?? "").split(/[,\s]+/).map((e) => e.trim().toLowerCase());
  if (!allowed.includes(email)) throw new Error("DEMO_OWNER_EMAIL ต้องอยู่ใน DEMO_ALLOWED_EMAILS");
  if (password.length < 16) throw new Error("DEMO_OWNER_PASSWORD ต้องยาวอย่างน้อย 16 ตัว");
  return { email, password };
}

export async function bootstrapOwner(client, owner) {
  const users = await client.query('select id from "user" where email = $1', [owner.email]);
  let userId = users.rows[0]?.id;
  if (!userId) {
    userId = randomUUID().replace(/-/g, "");
    await client.query(
      'insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ($1, $2, $3, true, now(), now())',
      [userId, owner.email.split("@")[0], owner.email],
    );
  }
  const acc = await client.query(`select id, password from account where "userId" = $1 and "providerId" = 'credential'`, [userId]);
  const row = acc.rows[0];
  if (row?.password && (await verifyPassword({ hash: row.password, password: owner.password }))) return "unchanged";
  const hash = await hashPassword(owner.password);
  if (row) {
    await client.query('update account set password = $1, "updatedAt" = now() where id = $2', [hash, row.id]);
    await client.query('delete from session where "userId" = $1', [userId]); // รหัสใหม่ = ออกจากระบบทุกเครื่อง
    return "password-updated";
  }
  await client.query(
    `insert into account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt") values ($1, $2, 'credential', $2, $3, now(), now())`,
    [randomUUID().replace(/-/g, ""), userId, hash],
  );
  return users.rows[0] ? "credential-added" : "created";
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
