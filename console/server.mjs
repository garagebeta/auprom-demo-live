#!/usr/bin/env node
// คอนโซลผู้ดูแลแพลตฟอร์ม (เว็บ Developer แยกจากแอปอู่) — ควบคุมทุกอู่
// รัน: node --experimental-strip-types console/server.mjs
// ความปลอดภัย (ทุกชั้น):
//   1) ล็อกอิน Better Auth (อีเมล+รหัสเดียวกับแอปอู่) ปิดการสมัคร ; สร้าง session ได้เฉพาะอีเมลใน CONSOLE_ADMIN_EMAILS
//      ที่เป็น platform admin ในฐานข้อมูล
//   2) ทุก /api ตรวจ session + allowlist + origin ของคอนโซล (กัน CSRF) ทุกครั้ง
//   3) ทุกคำสั่งรันในธุรกรรม SET LOCAL ROLE <rls role> พร้อม claims ของผู้ใช้ → ฟังก์ชัน platform_* ในฐานข้อมูลตรวจ
//      is_platform_admin() ซ้ำ และบันทึก platform_audit
// ไม่พิมพ์ connection string / รหัสผ่าน / secret ใด ๆ ลง log
import http from "node:http";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {
  allPhotoBytes,
  photoStats,
  restorePhotos,
  startPhotoBackup,
  wipePhotoBackups,
} from "./photo-backup.mjs";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { pgConnectOptions } from "../scripts/pg-ssl.mjs";
import { claimsFor, mtConfigFrom, q } from "../src/lib/mt/mt-config.ts";
import {
  ACTIONS,
  InputError,
  adviceKey,
  downloadName,
  emailAllowed,
  garagePrefix,
  garageSidePath,
  parseAdminEmails,
  reassignSeat,
  sameOrigin,
  securityHeaders,
} from "./console-lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const env = (k) => process.env[k]?.trim() || "";
const PORT = Number(env("PORT")) || 10000;
const CONSOLE_URL = (env("BETTER_AUTH_URL") || `http://localhost:${PORT}`).replace(/\/+$/, "");
const CONSOLE_ORIGIN = new URL(CONSOLE_URL).origin;
const ADMINS = parseAdminEmails(env("CONSOLE_ADMIN_EMAILS"));
const MT = mtConfigFrom(process.env);
if (!MT) throw new Error("ต้องตั้ง MT_SCHEMA");
if (!env("DATABASE_URL")) throw new Error("ต้องตั้ง DATABASE_URL");
if (env("BETTER_AUTH_SECRET").length < 32)
  throw new Error("ต้องตั้ง BETTER_AUTH_SECRET (อย่างน้อย 32 ตัวอักษร)");
const S = q(MT.schema);
const RLS = q(MT.role);

const pool = new pg.Pool(
  pgConnectOptions(env("DATABASE_URL"), { max: Number(env("PG_POOL_MAX")) || 4 }),
);
pool.on("error", (err) => console.error("[console] pg pool error:", err?.code || err?.message));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ───────── ไฟล์ข้างอู่ใน demo_objects (role ของเว็บเป็นเจ้าของตาราง) ─────────
async function readObject(path, fallback) {
  const r = await pool.query("select body from demo_objects where path = $1", [path]);
  if (!r.rows[0]) return fallback;
  try {
    return JSON.parse(r.rows[0].body);
  } catch {
    return fallback;
  }
}

async function writeObject(path, value) {
  const body = JSON.stringify(value);
  const etag = createHash("sha256").update(body).digest("hex").slice(0, 32);
  await pool.query(
    `insert into demo_objects(path, body, content_type, etag, updated_at) values ($1, $2, 'application/json', $3, now())
     on conflict (path) do update set body = excluded.body, content_type = excluded.content_type, etag = excluded.etag, updated_at = now()`,
    [path, body, etag],
  );
}

async function storageUsage() {
  const r = await pool.query(
    `select split_part(path, '/', 2) as gid, count(*)::int as files, coalesce(sum(octet_length(body)), 0)::bigint as bytes
       from demo_objects where path like 'garages/%' group by 1`,
  );
  return new Map(r.rows.map((row) => [row.gid, { files: row.files, bytes: Number(row.bytes) }]));
}

/** รายการชุดสำรองของอู่ + สถานะ/ขนาดการสำรองรูปแต่ละชุด */
async function snapshotsWithPhotos(run, garageId) {
  const snapshots = await run(`select * from ${S}.platform_list_snapshots($1)`, [garageId]);
  const stats = await photoStats(pool, garageId);
  return {
    snapshots: snapshots.map((row) => ({
      ...row,
      photos: stats.bySnapshot.get(row.snapshot_id) || null,
    })),
    photoStore: { files: stats.files, bytes: stats.bytes },
  };
}

/** เตรียมงานสำรองรูปของชุดสำรอง (รหัสรูปที่ชุดนี้อ้างอิง + ชุดที่ต้องเก็บไว้) */
async function photoBackupTask(run, garageId, snapshotId) {
  const refs =
    (await run(`select ${S}.platform_snapshot_media_refs($1, $2) as r`, [garageId, snapshotId]))[0]
      ?.r || [];
  const keep = (
    await run(`select snapshot_id::text from ${S}.platform_list_snapshots($1)`, [garageId])
  ).map((r) => r.snapshot_id);
  return { garageId, snapshotId, refs, keep };
}

// ───────── ฐานข้อมูลในฐานะผู้ดูแล (RLS role + claims) ─────────
async function asAdmin(user, ip, fn) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`set local role ${RLS}`);
    const claims = claimsFor(user.id, user.email);
    await client.query(
      "select set_config('request.jwt.claims', $1, true), set_config('app.garage_id', '', true), set_config('app.client_ip', $2, true)",
      [claims, String(ip || "").slice(0, 64)],
    );
    await client.query(`select ${S}.ensure_app_user(($1::jsonb ->> 'sub')::uuid, $2, '')`, [
      claims,
      user.email,
    ]);
    const ok = await client.query(`select ${S}.is_platform_admin() as ok`);
    if (ok.rows[0]?.ok !== true) throw new HttpError(403, "บัญชีนี้ไม่ใช่ผู้ดูแลแพลตฟอร์ม");
    const out = await fn((text, params) => client.query(text, params).then((r) => r.rows));
    await client.query("commit");
    return out;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function userById(id) {
  const r = await pool.query(`select id, email, name from "user" where id = $1 limit 1`, [id]);
  return r.rows[0] || null;
}

async function mayUseConsole(userId) {
  const user = await userById(userId);
  if (!user || !emailAllowed(ADMINS, user.email)) return false;
  try {
    await asAdmin({ id: user.id, email: String(user.email).toLowerCase() }, "", async () => true);
    return true;
  } catch {
    return false;
  }
}

// ───────── Better Auth (ใช้ตาราง user/account/session เดียวกับแอปอู่ ; ปิดการสมัคร) ─────────
const auth = betterAuth({
  baseURL: CONSOLE_URL,
  basePath: "/api/auth",
  secret: env("BETTER_AUTH_SECRET"),
  database: pool,
  trustedOrigins: [CONSOLE_ORIGIN],
  emailAndPassword: { enabled: true, disableSignUp: true },
  session: { expiresIn: 60 * 60 * 12, updateAge: 60 * 60, cookieCache: { enabled: false } },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 60,
    customRules: { "/sign-in/email": { window: 300, max: 5 } },
  },
  databaseHooks: {
    user: {
      create: {
        before: async () => {
          throw new APIError("FORBIDDEN", { message: "คอนโซลสร้างบัญชีใหม่ไม่ได้" });
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          if (!(await mayUseConsole(session.userId))) {
            throw new APIError("FORBIDDEN", {
              message: "บัญชีนี้ไม่มีสิทธิ์เข้าคอนโซลผู้ดูแลระบบ",
            });
          }
          return { data: session };
        },
      },
    },
  },
  advanced: {
    cookiePrefix: "auprom-console",
    useSecureCookies: CONSOLE_URL.startsWith("https://"),
    ipAddress: { ipAddressHeaders: ["true-client-ip", "x-forwarded-for"] },
  },
});

function clientIp(req) {
  const h =
    req.headers["true-client-ip"] ||
    req.headers["x-forwarded-for"] ||
    req.socket.remoteAddress ||
    "";
  return String(Array.isArray(h) ? h[0] : h)
    .split(",")[0]
    .trim()
    .slice(0, 64);
}

function webHeaders(req) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) for (const item of v) headers.append(k, item);
    else headers.set(k, v);
  }
  return headers;
}

async function readBody(req, limit = 65_536) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "ข้อมูลใหญ่เกินไป");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function send(res, status, body, type = "application/json; charset=utf-8", extra = {}) {
  const payload = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { ...securityHeaders(), "content-type": type, ...extra });
  res.end(payload);
}

async function recordLoginFailure(ip, email, status) {
  try {
    const list = await readObject("console/login-failures.json", []);
    const rows = Array.isArray(list) ? list : [];
    const masked = String(email || "")
      .replace(/^(.{2}).*(@.*)$/, "$1***$2")
      .slice(0, 120);
    await writeObject(
      "console/login-failures.json",
      [{ at: new Date().toISOString(), ip, email: masked, status }, ...rows].slice(0, 200),
    );
  } catch {
    /* บันทึกไม่ได้ไม่ขวางการตอบ */
  }
}

async function handleAuth(req, res) {
  const url = new URL(req.url, CONSOLE_URL);
  const body =
    req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req, 16_384);
  const request = new Request(url, { method: req.method, headers: webHeaders(req), body });
  const response = await auth.handler(request);
  const out = Buffer.from(await response.arrayBuffer());
  const headers = { ...securityHeaders() };
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() !== "set-cookie") headers[key] = value;
  });
  const cookies =
    typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  if (cookies.length) headers["set-cookie"] = cookies;
  res.writeHead(response.status, headers);
  res.end(out);
  if (url.pathname === "/api/auth/sign-in/email" && req.method === "POST") {
    let email = "";
    try {
      email = JSON.parse(String(body || "{}")).email || "";
    } catch {
      /* ignore */
    }
    if (response.status >= 400) await recordLoginFailure(clientIp(req), email, response.status);
    else {
      try {
        const data = JSON.parse(out.toString("utf8"));
        if (data?.user?.id) {
          await asAdmin(
            { id: data.user.id, email: String(data.user.email).toLowerCase() },
            clientIp(req),
            (run) => run(`select ${S}.platform_log('login', null, '{}'::jsonb)`),
          );
        }
      } catch {
        /* ignore */
      }
    }
  }
}

async function currentAdmin(req) {
  const session = await auth.api.getSession({ headers: webHeaders(req) }).catch(() => null);
  const user = session?.user;
  if (!user?.id || !user.email) throw new HttpError(401, "ยังไม่ได้ล็อกอิน");
  const email = String(user.email).toLowerCase();
  if (!emailAllowed(ADMINS, email))
    throw new HttpError(403, "บัญชีนี้ไม่มีสิทธิ์เข้าคอนโซลผู้ดูแลระบบ");
  return { id: user.id, email, name: user.name || "" };
}

// ───────── คำสั่งของคอนโซล ─────────
const HANDLERS = {
  async "garages.list"(run) {
    const rows = await run(`select * from ${S}.platform_garage_stats()`);
    const usage = await storageUsage();
    const backups = await allPhotoBytes(pool);
    return rows.map((r) => ({
      ...r,
      storage: usage.get(r.garage_id) || { files: 0, bytes: 0 },
      photoBackup: backups.get(r.garage_id) || { files: 0, bytes: 0 },
    }));
  },
  async "garage.create"(run, i) {
    const rows = await run(`select ${S}.platform_create_garage($1, $2, $3)::text as id`, [
      i.slug,
      i.name,
      i.ownerEmail,
    ]);
    return { garageId: rows[0]?.id };
  },
  async "garage.update"(run, i) {
    await run(`select ${S}.platform_update_garage($1, $2, $3, $4, $5, $6)`, [
      i.garageId,
      i.name,
      i.slug,
      i.phone,
      i.address,
      i.taxId,
    ]);
    return { ok: true };
  },
  async "garage.status"(run, i) {
    await run(`select ${S}.platform_set_garage_status($1, $2)`, [i.garageId, i.status]);
    return { ok: true };
  },
  async "garage.delete"(run, i) {
    await run(`select ${S}.platform_delete_garage($1, $2)`, [i.garageId, i.confirm]);
    return {
      ok: true,
      afterCommit: { wipePrefix: garagePrefix(i.garageId), wipePhotoBackups: i.garageId },
    };
  },
  async "garage.detail"(run, i) {
    const [garage] = await run(`select * from ${S}.platform_garage_stats() where garage_id = $1`, [
      i.garageId,
    ]);
    if (!garage) throw new HttpError(404, "ไม่พบอู่");
    const branches = await run(`select * from ${S}.platform_list_branches($1)`, [i.garageId]);
    const members = await run(`select * from ${S}.platform_list_members($1)`, [i.garageId]);
    const { snapshots, photoStore } = await snapshotsWithPhotos(run, i.garageId);
    const usage = (await storageUsage()).get(i.garageId) || { files: 0, bytes: 0 };
    const limits = (await run(`select ${S}.platform_photo_limits($1) as l`, [i.garageId]))[0]?.l;
    return {
      garage: { ...garage, storage: usage },
      branches,
      members,
      snapshots,
      photoStore,
      limits,
    };
  },
  async "garage.export"(run, i) {
    const [g] = await run(`select slug from ${S}.platform_garage_stats() where garage_id = $1`, [
      i.garageId,
    ]);
    const rows = await run(`select ${S}.platform_export_garage($1) as doc`, [i.garageId]);
    return { filename: downloadName(g?.slug, "export"), doc: rows[0]?.doc };
  },
  async "members.set"(run, i) {
    await run(`select ${S}.platform_set_member($1, $2, $3, $4::uuid, $5)`, [
      i.garageId,
      i.email,
      i.role,
      i.branchId,
      i.active,
    ]);
    return { ok: true };
  },
  async "members.remove"(run, i) {
    await run(`select ${S}.platform_remove_member($1, $2)`, [i.garageId, i.email]);
    return { ok: true };
  },
  async "members.reset"(run, i) {
    if (emailAllowed(ADMINS, i.email))
      throw new HttpError(400, "บัญชีผู้ดูแลรีเซ็ตจากคอนโซลไม่ได้");
    await run(`select ${S}.platform_reset_user_link($1)`, [i.email]);
    return { ok: true, afterCommit: { endSessionsFor: i.email } };
  },
  async "history.read"(run, i) {
    const rows = await run(
      `select ${S}.platform_read_history($1, $2::timestamptz, $3::timestamptz, 1000) as h`,
      [i.garageId, i.from, i.to],
    );
    return { entries: rows[0]?.h || [] };
  },
  async "audit.read"(run, i) {
    const rows = await run(`select ${S}.platform_read_audit($1::uuid, 300) as a`, [i.garageId]);
    const failures = i.garageId ? [] : await readObject("console/login-failures.json", []);
    return {
      entries: rows[0]?.a || [],
      loginFailures: Array.isArray(failures) ? failures.slice(0, 50) : [],
    };
  },
  async "snapshots.list"(run, i) {
    return snapshotsWithPhotos(run, i.garageId);
  },
  async "snapshots.create"(run, i) {
    const rows = await run(`select ${S}.platform_snapshot_garage($1, $2)::text as id`, [
      i.garageId,
      i.note,
    ]);
    const snapshotId = rows[0]?.id;
    // สำรองรูปต่อแบบเพิ่มทีละส่วน (เบื้องหลัง) — รูปที่มีในที่เก็บแล้วไม่เก็บซ้ำ
    return {
      snapshotId,
      photos: "running",
      afterCommit: { photoBackup: await photoBackupTask(run, i.garageId, snapshotId) },
    };
  },
  async "snapshots.photos"(run, i) {
    return {
      ok: true,
      photos: "running",
      afterCommit: { photoBackup: await photoBackupTask(run, i.garageId, i.snapshotId) },
    };
  },
  async "limits.get"(run, i) {
    return {
      limits: (await run(`select ${S}.platform_photo_limits($1) as l`, [i.garageId]))[0]?.l,
    };
  },
  async "limits.set"(run, i) {
    const rows = await run(`select ${S}.platform_set_photo_limits($1, $2, $3) as l`, [
      i.garageId,
      i.doc,
      i.damage,
    ]);
    return { limits: rows[0]?.l };
  },
  async "snapshots.download"(run, i) {
    const [g] = await run(`select slug from ${S}.platform_garage_stats() where garage_id = $1`, [
      i.garageId,
    ]);
    const rows = await run(`select ${S}.platform_get_snapshot($1, $2) as doc`, [
      i.garageId,
      i.snapshotId,
    ]);
    return { filename: downloadName(g?.slug, "snapshot"), doc: rows[0]?.doc };
  },
  async "snapshots.restore"(run, i) {
    // ตรวจ slug ที่พิมพ์ยืนยันก่อนแตะข้อมูลใด ๆ (ฐานข้อมูลตรวจซ้ำอีกครั้ง)
    const [g] = await run(`select slug from ${S}.platform_garage_stats() where garage_id = $1`, [
      i.garageId,
    ]);
    if (!g) throw new HttpError(404, "ไม่พบอู่");
    if (g.slug !== i.confirm) throw new HttpError(400, "พิมพ์ slug ของอู่ยืนยันไม่ตรง");
    // 1) นำรูปที่หายไปกลับเข้าที่เก็บของอู่ก่อน (รูปที่ยังอยู่ไม่แตะ) 2) แล้วจึงกู้ข้อมูลใบงาน
    const photos = await restorePhotos(pool, i.garageId, i.snapshotId);
    const rows = await run(`select ${S}.platform_restore_snapshot($1, $2, $3)::text as id`, [
      i.garageId,
      i.snapshotId,
      i.confirm,
    ]);
    const safetySnapshotId = rows[0]?.id;
    // ชุดสำรองอัตโนมัติก่อนกู้ก็สำรองรูปด้วย (ย้อนกลับได้ครบ)
    const task = safetySnapshotId ? await photoBackupTask(run, i.garageId, safetySnapshotId) : null;
    return { safetySnapshotId, photos, afterCommit: task ? { photoBackup: task } : undefined };
  },
  async "devices.list"(run, i) {
    await run(`select 1 from ${S}.platform_list_branches($1) limit 1`, [i.garageId]);
    const seats = await readObject(garageSidePath(i.garageId, "device-seats.json"), []);
    const access = await readObject(garageSidePath(i.garageId, "dev-access.json"), []);
    return {
      seats: Array.isArray(seats) ? seats : [],
      access: Array.isArray(access) ? access.slice(0, 200) : [],
    };
  },
  async "devices.assign"(run, i) {
    const doc =
      (await run(`select ${S}.platform_export_garage($1) -> 'shop' as shop`, [i.garageId]))[0]
        ?.shop || {};
    const names = new Set(
      [
        "creators",
        "owners",
        "managers",
        "accountants",
        "advisors",
        "mechanics",
        "contractors",
        "qcInspectors",
      ]
        .flatMap((k) => (Array.isArray(doc[k]) ? doc[k] : []))
        .map((n) => String(n).trim())
        .filter(Boolean),
    );
    const seatsPath = garageSidePath(i.garageId, "device-seats.json");
    const accessPath = garageSidePath(i.garageId, "dev-access.json");
    const seats = await readObject(seatsPath, []);
    const access = await readObject(accessPath, []);
    const out = reassignSeat(
      Array.isArray(seats) ? seats : [],
      Array.isArray(access) ? access : [],
      i,
      names,
    );
    await run(`select ${S}.platform_log('device.assign', $1, $2::jsonb)`, [
      i.garageId,
      JSON.stringify({ ip: i.ip, deviceId: i.deviceId, name: i.name }),
    ]);
    return {
      ok: true,
      who: out.who,
      afterCommit: {
        write: [
          [seatsPath, out.seats],
          [accessPath, out.access],
        ],
      },
    };
  },
  async "advice.list"(run, i) {
    await run(`select 1 from ${S}.platform_list_branches($1) limit 1`, [i.garageId]);
    const rows = await readObject(garageSidePath(i.garageId, "dev-learning.json"), []);
    return { learning: Array.isArray(rows) ? rows.slice(0, 80) : [] };
  },
  async "advice.decide"(run, i) {
    const path = garageSidePath(i.garageId, "dev-learning.json");
    const rows = await readObject(path, []);
    const list = Array.isArray(rows) ? rows : [];
    const id = createHash("sha256").update(i.text).digest("hex").slice(0, 12);
    const next = [
      { id, text: i.text, status: i.status, at: new Date().toISOString() },
      ...list.filter((r) => r.id !== id),
    ].slice(0, 80);
    await run(`select ${S}.platform_log('advice.decide', $1, $2::jsonb)`, [
      i.garageId,
      JSON.stringify({ status: i.status, text: i.text.slice(0, 120) }),
    ]);
    return { learning: next, afterCommit: { write: [[path, next]] } };
  },
  async "advice.ask"(run, i) {
    const [g] = await run(`select * from ${S}.platform_garage_stats() where garage_id = $1`, [
      i.garageId,
    ]);
    if (!g) throw new HttpError(404, "ไม่พบอู่");
    const key = env("XAI_API_KEY");
    if (!key) return { ok: false, reason: "no-key", lines: [] };
    const path = garageSidePath(i.garageId, "dev-learning.json");
    const learning = await readObject(path, []);
    const memory = (Array.isArray(learning) ? learning : [])
      .slice(0, 30)
      .map(
        (r) =>
          `${r.status === "approved" ? "อนุมัติ" : r.status === "rejected" ? "ไม่อนุมัติ" : "เคยเสนอแล้ว"}: ${r.text}`,
      )
      .join("\n");
    const summary = `อู่ ${g.name}: ใบงาน ${g.jobs}, ลูกค้า ${g.customers}, พนักงาน ${g.staff}, สมาชิก ${g.members}, รูป ${g.photos}, ประวัติ ${g.history}, สถานะ ${g.status}`;
    const r = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: env("XAI_MODEL") || "grok-4-1-fast-non-reasoning",
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content:
              "คุณเป็นที่ปรึกษาผู้พัฒนาโปรแกรมอู่ซ่อมรถภาษาไทย ตอบเป็นข้อสั้น ไม่เกิน 6 ข้อ ขึ้นต้นด้วย - ห้ามเสนอซ้ำข้อที่เคยเสนอ/อนุมัติ/ไม่อนุมัติแล้ว ถ้าไม่มีเรื่องใหม่ให้ตอบ - ไม่มีข้อเสนอใหม่",
          },
          { role: "user", content: `${summary}\n\nความจำ:\n${memory || "ยังไม่มี"}` },
        ],
      }),
    });
    if (!r.ok) return { ok: false, reason: "api", lines: [] };
    const data = await r.json();
    const lines = String(data?.choices?.[0]?.message?.content || "")
      .split("\n")
      .map((l) => l.replace(/^\s*-\s*/, "").trim())
      .filter((l) => l.length >= 8)
      .slice(0, 6);
    const list = Array.isArray(learning) ? learning : [];
    let next = list;
    for (const line of lines) {
      if (next.some((row) => adviceKey(row.text) === adviceKey(line))) continue;
      next = [
        {
          id: createHash("sha256").update(line).digest("hex").slice(0, 12),
          text: line.slice(0, 400),
          status: "seen",
          at: new Date().toISOString(),
        },
        ...next,
      ];
    }
    return { ok: true, lines, afterCommit: { write: [[path, next.slice(0, 80)]] } };
  },
  async "signups.list"() {
    const gate = await readObject("auth/signup-gate.json", { otps: [] });
    const now = Date.now();
    return {
      requests: (Array.isArray(gate?.otps) ? gate.otps : [])
        .filter((row) => row && row.exp > now)
        .map((row) => ({
          email: row.email,
          name: row.name,
          code: row.code,
          exp: row.exp,
          sent: row.sent,
        })),
    };
  },
  async "admins.list"(run) {
    return { admins: await run(`select * from ${S}.platform_list_admins()`), allowlist: ADMINS };
  },
};

async function afterCommit(task) {
  if (!task) return;
  if (task.wipePrefix)
    await pool.query("delete from demo_objects where path like $1", [`${task.wipePrefix}%`]);
  if (task.wipePhotoBackups) await wipePhotoBackups(pool, task.wipePhotoBackups);
  if (task.photoBackup) void startPhotoBackup(pool, task.photoBackup);
  if (task.endSessionsFor) {
    await pool.query(
      `delete from "session" where "userId" in (select id from "user" where lower(email) = $1)`,
      [task.endSessionsFor],
    );
  }
  for (const [path, value] of task.write || []) await writeObject(path, value);
}

function dbError(err) {
  if (err instanceof HttpError) return err;
  if (err instanceof InputError) return new HttpError(400, err.message);
  const code = err?.code;
  const msg = String(err?.message || "");
  if (code === "42501") return new HttpError(403, msg || "ไม่มีสิทธิ์");
  if (code === "23505")
    return new HttpError(400, msg.includes("slug") ? "ชื่อย่อ (slug) นี้ถูกใช้แล้ว" : "ข้อมูลซ้ำ");
  if (code === "23514")
    return new HttpError(
      400,
      msg.includes("slug") ? "ชื่อย่อ (slug) ไม่ถูกต้อง" : msg || "ข้อมูลไม่ผ่านเงื่อนไข",
    );
  if (code === "P0001" || code === "23503") return new HttpError(400, msg || "ทำรายการไม่ได้");
  console.error("[console] error:", code || "", msg.slice(0, 200));
  return new HttpError(500, "เกิดข้อผิดพลาด ลองใหม่อีกครั้ง");
}

async function handleApi(req, res, url) {
  if (url.pathname === "/api/me" && req.method === "GET") {
    try {
      const me = await currentAdmin(req);
      return send(res, 200, { email: me.email, name: me.name });
    } catch (err) {
      const e = dbError(err);
      return send(res, e.status, { error: e.message });
    }
  }
  if (url.pathname !== "/api/action" || req.method !== "POST")
    return send(res, 404, { error: "ไม่พบ" });
  try {
    if (!sameOrigin(req.headers.origin, req.headers.referer, CONSOLE_ORIGIN))
      throw new HttpError(403, "คำขอไม่ได้มาจากคอนโซล");
    if (!String(req.headers["content-type"] || "").startsWith("application/json"))
      throw new HttpError(415, "ต้องเป็น JSON");
    const me = await currentAdmin(req);
    const raw = await readBody(req);
    let body;
    try {
      body = JSON.parse(raw.toString("utf8") || "{}");
    } catch {
      throw new HttpError(400, "JSON ไม่ถูกต้อง");
    }
    const action = String(body?.action || "");
    const parse = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
    const handler = Object.hasOwn(HANDLERS, action) ? HANDLERS[action] : null;
    if (!parse || !handler) throw new HttpError(400, "ไม่รู้จักคำสั่งนี้");
    const input = parse(body);
    const result = await asAdmin(me, clientIp(req), (run) => handler(run, input));
    const { afterCommit: task, ...rest } =
      result && typeof result === "object" && !Array.isArray(result) ? result : { data: result };
    await afterCommit(task);
    return send(res, 200, Array.isArray(result) ? { data: result } : rest);
  } catch (err) {
    const e = dbError(err);
    return send(res, e.status, { error: e.message });
  }
}

const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
};

export const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", CONSOLE_URL);
    if (url.pathname === "/healthz") return send(res, 200, "ok", "text/plain; charset=utf-8");
    if (url.pathname === "/robots.txt")
      return send(res, 200, "User-agent: *\nDisallow: /\n", "text/plain; charset=utf-8");
    if (url.pathname.startsWith("/api/auth/")) return await handleAuth(req, res);
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    const hit = STATIC[url.pathname];
    if (hit && req.method === "GET")
      return send(res, 200, await readFile(join(here, "public", hit[0])), hit[1]);
    return send(res, 404, "ไม่พบหน้านี้", "text/plain; charset=utf-8");
  } catch (err) {
    const e = dbError(err);
    if (!res.headersSent) send(res, e.status, { error: e.message });
  }
});

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = await pool.query("select current_schema() as s");
  const want = env("DEMO_APP_SCHEMA");
  if (want && check.rows[0].s !== want) throw new Error(`current_schema ไม่ใช่ ${want}`);
  server.listen(PORT, "0.0.0.0", () => {
    console.log(
      `[console] คอนโซลผู้ดูแลระบบพร้อมที่พอร์ต ${PORT} (schema ${MT.schema}, ผู้ดูแลที่อนุญาต ${ADMINS.length} บัญชี)`,
    );
  });
}
