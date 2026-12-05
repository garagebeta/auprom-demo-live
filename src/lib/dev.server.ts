import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { getRequest } from "@tanstack/react-start/server";
import { APP_VERSION_CENTS, APP_VERSION_NAME } from "@/lib/app-version";
import { env } from "@/lib/env.server";
import { garageObjectPath, ownerFromAuth, replaceGarageBlob, type GarageBlob, type ShopOwner } from "@/lib/garage-cloud.server";
import { storageDownload, storageListMeta, storageUpload } from "@/lib/object-storage.server";
import { credentialPasswordMatches, devUnlockDecision, devUnlockUsesLoginPassword, envDevPasswordOk } from "@/lib/dev-unlock";
import { can } from "@/lib/tenant/tenant";
import { mtEnabled, mtIsPlatformAdmin } from "@/lib/mt/mt-db.server";

/** ถ้าตั้งไว้ ใช้ค่านี้ตามพฤติกรรมเดิม ; ถ้าไม่ตั้ง ในโหมด DB/เว็บล็อกจะเทียบกับรหัสล็อกอินของเจ้าของหรือผู้ดูแลแพลตฟอร์ม */
const DEV_PASSWORD = process.env.DEV_PASSWORD?.trim() || "";
const FILE_LIMIT = 52_428_800;
const ACCESS_LIMIT = 200;

export type AccessRow = { ip: string; at: string; who: string; deviceId?: string };
export type Decision = { id: string; text: string; status: "approved" | "rejected" | "seen"; at: string };
export type AppVersion = {
  id: string;
  name: string;
  cents: number;
  note: string;
  at: string;
  jobCount: number;
  customerCount: number;
};

const VERSION_START = 101;

function versionName(cents: number): string {
  return `ERP ${(cents / 100).toFixed(2)}`;
}

function sidePath(ownerKey: string, name: string): string {
  return garageObjectPath(ownerKey).replace(/garage\.json$/, name);
}

export function clientIp(): string {
  const request = getRequest();
  if (!request) return "ไม่ทราบ";
  const header =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for") ||
    "";
  const ip = header.split(",")[0]?.trim() || "ไม่ทราบ";
  return ip.slice(0, 64);
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  const raw = await storageDownload(path);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function linksFor(owner: ShopOwner) {
  const prefix = garageObjectPath(owner.ownerKey).replace(/garage\.json$/, "");
  return {
    // DEMO: no external database / storage dashboards
    databaseUrl: "",
    backupUrl: "",
    backupPath: `${prefix}backups/`,
    garagePath: garageObjectPath(owner.ownerKey),
  };
}

function passwordOk(input: string): boolean {
  return envDevPasswordOk(DEV_PASSWORD, input);
}

function signingSecret(): string {
  return DEV_PASSWORD || process.env.BETTER_AUTH_SECRET?.trim() || "";
}

function sign(userId: string, exp: number): string {
  const key = signingSecret();
  if (!key) throw new Error("ไม่ได้รับอนุญาต");
  return createHmac("sha256", key).update(`${userId}.${exp}`).digest("hex");
}

export type ThreatRow = { ip: string; at: string; kind: "fail" | "lock"; note: string };

export type DeviceSeat = { ip: string; deviceId: string; name: string; nick: string; at: string };

function seatLabel(seat: { name: string; nick: string }): string {
  const name = seat.name.trim();
  const nick = seat.nick.trim();
  return nick ? `${name} (${nick})` : name;
}

function seatForDevice(list: DeviceSeat[], deviceId: string): DeviceSeat | null {
  const id = deviceId.trim();
  if (!id) return null;
  return list.find((row) => row.deviceId === id && row.name.trim()) || null;
}

async function readSeats(owner: ShopOwner): Promise<DeviceSeat[]> {
  const rows = await readJson<DeviceSeat[]>(sidePath(owner.ownerKey, "device-seats.json"), []);
  if (!Array.isArray(rows)) return [];
  return rows.filter((row) => row && typeof row.name === "string" && typeof row.ip === "string").slice(0, 200);
}

async function writeSeats(owner: ShopOwner, list: DeviceSeat[]): Promise<void> {
  await storageUpload(sidePath(owner.ownerKey, "device-seats.json"), JSON.stringify(list.slice(0, 200)));
}

export async function trustedStaffName(owner: ShopOwner, deviceId: string, claimed: string, creators: string[]): Promise<string> {
  const name = claimed.trim();
  if (!name) return "";
  if (!creators.some((item) => item.trim() === name)) return name;
  const seat = seatForDevice(await readSeats(owner), deviceId);
  return seat?.name === name ? name : "";
}

async function creatorNames(owner: ShopOwner): Promise<Set<string>> {
  const { loadGarageBlob } = await import("@/lib/garage-cloud.server");
  const { DEFAULT_CREATORS } = await import("@/lib/types");
  const blob = await loadGarageBlob(owner).catch(() => null);
  const names = new Set<string>(DEFAULT_CREATORS);
  for (const name of blob?.shop.creators ?? []) {
    const next = name.trim();
    if (next) names.add(next);
  }
  return names;
}

async function isDevUnlockAdmin(owner: ShopOwner): Promise<boolean> {
  try {
    if (mtEnabled()) return mtIsPlatformAdmin({ userId: owner.userId, email: owner.email });
    const { loadPlatformAdmins } = await import("@/lib/tenant-admin.server");
    const { isPlatformAdmin } = await import("@/lib/tenant/tenant");
    return isPlatformAdmin(await loadPlatformAdmins(), owner.email);
  } catch {
    return false;
  }
}

async function loginPasswordOk(userId: string, password: string): Promise<boolean> {
  try {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql.query<{ password: string | null }>(
      `select password from account where "userId" = $1 and "providerId" = 'credential' limit 1`,
      [userId],
    );
    return credentialPasswordMatches(rows[0]?.password, password);
  } catch {
    return false;
  }
}

async function verifyDevPassword(owner: ShopOwner, password: string): Promise<{ ok: true } | { ok: false; locked: boolean }> {
  const decision = devUnlockDecision({
    devPassword: DEV_PASSWORD,
    entered: password,
    usesLoginFallback: devUnlockUsesLoginPassword(process.env),
    isPlatformAdmin: DEV_PASSWORD ? false : await isDevUnlockAdmin(owner),
    isActiveGarageOwner: Boolean(owner.tenant && owner.garageId && can(owner.tenant, owner.garageId, null, "owner")),
  });
  if (decision === "env-ok") return { ok: true };
  if (decision === "login-eligible" && (await loginPasswordOk(owner.userId, password))) return { ok: true };
  const path = sidePath(owner.ownerKey, "dev-threats.json");
  try {
    const rows = await readJson<ThreatRow[]>(path, []);
    const list = (Array.isArray(rows) ? rows : []).filter((row): row is ThreatRow => row?.kind === "fail" || row?.kind === "lock");
    const next = [
      { ip: clientIp(), at: new Date().toISOString(), kind: "fail" as const, note: "รหัส Developer ไม่ถูกต้อง" },
      ...list,
    ].slice(0, 200);
    await storageUpload(path, JSON.stringify(next));
  } catch {
    /* บันทึกรหัสผิดไม่สำเร็จ ยังให้ลองใหม่ได้ */
  }
  return { ok: false, locked: false };
}

export async function unlockDev(userId: string, bearerToken: string | undefined, password: string) {
  const owner = await ownerFromAuth({ userId, bearerToken });
  const checked = await verifyDevPassword(owner, password);
  if (!checked.ok) return { ok: false as const, locked: checked.locked };
  const exp = Date.now() + 12 * 60 * 60 * 1000;
  return { ok: true as const, token: `${exp}.${sign(userId, exp)}`, exp, locked: false as const };
}

export function assertDev(userId: string, token: string) {
  const [expRaw, sig] = token.split(".");
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Date.now() || !sig) throw new Error("รหัสหมดเวลา ใส่ใหม่");
  const expected = sign(userId, exp);
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error("ไม่ได้รับอนุญาต");
}


async function listMeta(prefix: string): Promise<Array<{ name: string; size: number }>> {
  const res = await fetchList(prefix);
  return res;
}

async function fetchList(prefix: string): Promise<Array<{ name: string; size: number }>> {
  const out: Array<{ name: string; size: number }> = [];
  for (let offset = 0; offset < 20000; offset += 1000) {
    const rows = await storageListMeta(prefix, 1000, offset).catch(() => []);
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

export async function inspectDev(userId: string, bearerToken: string | undefined, token: string) {
  assertDev(userId, token);
  const owner = await ownerFromAuth({ userId, bearerToken });
  const garagePath = garageObjectPath(owner.ownerKey);
  const prefix = garagePath.slice(0, garagePath.lastIndexOf("/") + 1);
  const [rootFiles, media, backups] = await Promise.all([
    listMeta(prefix),
    listMeta(`${prefix}media/`),
    listMeta(`${prefix}backups/`),
  ]);
  const names = new Set(rootFiles.map((file) => file.name));
  const garage = rootFiles.find((file) => file.name === "garage.json");
  const mediaBytes = media.reduce((sum, file) => sum + file.size, 0);
  const backupBytes = backups.reduce((sum, file) => sum + file.size, 0);
  let garageBytes = garage?.size || 0;
  if (names.has("garage.json") && garageBytes === 0) {
    const raw = await storageDownload(garagePath);
    garageBytes = raw?.length || 0;
  }
  const readListed = async <T>(file: string, fallback: T): Promise<T> => {
    if (!names.has(file)) return fallback;
    return readJson<T>(sidePath(owner.ownerKey, file), fallback);
  };
  const links = linksFor(owner);
  const access = await readListed<AccessRow[]>("dev-access.json", []);
  const learning = await readListed<Decision[]>("dev-learning.json", []);
  const versions = await readListed<AppVersion[]>("dev-versions.json", []);
  const threats = await readListed<ThreatRow[]>("dev-threats.json", []);
  const { listSignupRequests } = await import("@/lib/signup-gate.server");
  const signupRequests = await listSignupRequests();
  return {
    ok: true as const,
    ownerMode: owner.email ? "email" : "user",
    garageBytes,
    mediaCount: media.length,
    mediaBytes,
    backupCount: backups.length,
    backupBytes,
    fileLimit: FILE_LIMIT,
    usedBytes: garageBytes + mediaBytes + backupBytes,
    links,
    access: Array.isArray(access) ? access.slice(0, ACCESS_LIMIT) : [],
    learning: Array.isArray(learning) ? learning.slice(0, 80) : [],
    versions: Array.isArray(versions) ? versions.slice(0, 20) : [],
    currentVersion: APP_VERSION_NAME,
    threats: Array.isArray(threats) ? threats.slice(0, 80) : [],
    signupRequests,
  };
}

export async function recordAccess(userId: string, bearerToken: string | undefined, whoName = "", deviceId = "") {
  const owner = await ownerFromAuth({ userId, bearerToken });
  const path = sidePath(owner.ownerKey, "dev-access.json");
  const rows = await readJson<AccessRow[]>(path, []);
  const list = Array.isArray(rows) ? rows : [];
  const ip = clientIp();
  const mark = deviceId.trim().slice(0, 80);
  const seats = await readSeats(owner).catch(() => [] as DeviceSeat[]);
  const seat = seatForDevice(seats, mark);
  const who = seat ? seatLabel(seat) : whoName.trim().slice(0, 80) || owner.email || owner.userId.slice(0, 8);
  const now = new Date().toISOString();
  if (mark) {
    let index = list.findIndex((row) => row.deviceId === mark && row.ip === ip);
    if (index < 0) {
      index = list.findIndex((row) => !row.deviceId && row.ip === ip && Date.now() - Date.parse(row.at) < 30 * 60 * 1000);
    }
    if (index >= 0) {
      const current = list[index];
      if (!current) return { ok: true as const, skipped: true as const };
      if (current.who === who && current.deviceId === mark) return { ok: true as const, skipped: true as const };
      const next = [{ ...current, who, deviceId: mark }, ...list.filter((_, i) => i !== index)].slice(0, ACCESS_LIMIT);
      await storageUpload(path, JSON.stringify(next));
      return { ok: true as const, skipped: false as const };
    }
  }
  const latest = list[0];
  if (latest && latest.ip === ip && latest.who === who && Date.now() - Date.parse(latest.at) < 30 * 60 * 1000) {
    return { ok: true as const, skipped: true as const };
  }
  const next = [{ ip, at: now, who, ...(mark ? { deviceId: mark } : {}) }, ...list].slice(0, ACCESS_LIMIT);
  await storageUpload(path, JSON.stringify(next));
  return { ok: true as const, skipped: false as const };
}

export async function loadDeviceSeat(userId: string, bearerToken: string | undefined, deviceId: string) {
  const owner = await ownerFromAuth({ userId, bearerToken });
  const ip = clientIp();
  const mark = deviceId.trim().slice(0, 80);
  const list = await readSeats(owner);
  let seat = seatForDevice(list, mark);
  if (!seat && mark && ip !== "ไม่ทราบ") {
    const assigned = list.find((row) => row.ip === ip && row.deviceId === `ip:${ip}` && row.name.trim());
    if (assigned) {
      seat = { ...assigned, deviceId: mark, ip };
      try {
        await writeSeats(
          owner,
          list.map((row) => (row.deviceId === assigned.deviceId ? seat! : row)),
        );
      } catch {
        seat = assigned;
      }
    }
  }
  if (!seat) return { seat: null as { name: string; nick: string } | null };
  if (ip !== "ไม่ทราบ" && seat.ip !== ip) {
    try {
      await writeSeats(
        owner,
        list.map((row) => (row.deviceId === mark ? { ...row, ip } : row)),
      );
    } catch {
      /* ชื่อเดิมยังอยู่ แม้ปรับ IP ไม่สำเร็จ */
    }
  }
  return { seat: { name: seat.name, nick: seat.nick || "" } };
}

export async function saveDeviceSeat(
  userId: string,
  bearerToken: string | undefined,
  deviceId: string,
  name: string,
  nick: string,
  password: string,
) {
  const owner = await ownerFromAuth({ userId, bearerToken });
  const ip = clientIp();
  const mark = deviceId.trim().slice(0, 80);
  const staff = name.trim().slice(0, 80);
  const label = nick.trim().slice(0, 80);
  if (!staff || !mark) return { ok: false as const, reason: "empty" as const };
  const list = await readSeats(owner);
  const existing = seatForDevice(list, mark);
  if (existing) {
    return { ok: false as const, reason: "locked-name" as const, seat: { name: existing.name, nick: existing.nick || "" } };
  }
  const creators = await creatorNames(owner);
  if (creators.has(staff)) {
    if (!password.trim()) return { ok: false as const, reason: "needPassword" as const };
    const checked = await verifyDevPassword(owner, password);
    if (!checked.ok) return { ok: false as const, reason: checked.locked ? ("blocked" as const) : ("password" as const) };
  }
  const seat: DeviceSeat = { ip, deviceId: mark, name: staff, nick: label, at: new Date().toISOString() };
  const next = [seat, ...list.filter((row) => row.deviceId !== mark)].slice(0, 200);
  await writeSeats(owner, next);
  return { ok: true as const, seat: { name: staff, nick: label } };
}

export async function reassignDeviceSeat(
  userId: string,
  bearerToken: string | undefined,
  token: string,
  ip: string,
  deviceId: string,
  name: string,
  nick: string,
) {
  assertDev(userId, token);
  const owner = await ownerFromAuth({ userId, bearerToken });
  const staff = name.trim().slice(0, 80);
  const label = nick.trim().slice(0, 80);
  const mark = deviceId.trim().slice(0, 80);
  const host = ip.trim().slice(0, 64);
  if (!staff || !host) throw new Error("ยังไม่ระบุชื่อหรือ IP");
  const creators = await creatorNames(owner);
  const blob = await import("@/lib/garage-cloud.server").then((mod) => mod.loadGarageBlob(owner).catch(() => null));
  const shop = blob?.shop;
  const allowed = new Set<string>([
    ...creators,
    ...(shop?.owners ?? []),
    ...(shop?.managers ?? []),
    ...(shop?.accountants ?? []),
    ...(shop?.advisors ?? []),
    ...(shop?.mechanics ?? []),
    ...(shop?.contractors ?? []),
    ...(shop?.qcInspectors ?? []),
  ].map((item) => item.trim()).filter(Boolean));
  if (!allowed.has(staff)) throw new Error("ไม่มีชื่อนี้ในรายชื่ออู่");
  const list = await readSeats(owner);
  const now = new Date().toISOString();
  let found = false;
  const next = list.map((row) => {
    const sameDevice = mark && row.deviceId === mark;
    const sameIp = !mark && row.ip === host;
    if (!sameDevice && !sameIp) return row;
    found = true;
    return { ...row, ip: host || row.ip, deviceId: mark || row.deviceId, name: staff, nick: label, at: now };
  });
  const seats = found ? next : [{ ip: host, deviceId: mark || `ip:${host}`, name: staff, nick: label, at: now }, ...list].slice(0, 200);
  await writeSeats(owner, seats);
  const who = seatLabel({ name: staff, nick: label });
  const path = sidePath(owner.ownerKey, "dev-access.json");
  const rows = await readJson<AccessRow[]>(path, []);
  const access = Array.isArray(rows) ? rows : [];
  let hit = false;
  const patched = access.map((row) => {
    const sameDevice = mark && row.deviceId === mark;
    const sameIp = row.ip === host && (!mark || !row.deviceId || row.deviceId === mark);
    if (!sameDevice && !sameIp) return row;
    hit = true;
    return { ...row, who, ip: host, deviceId: mark || row.deviceId, at: now };
  });
  const logged = hit ? patched : [{ ip: host, at: now, who, ...(mark ? { deviceId: mark } : {}) }, ...access];
  await storageUpload(path, JSON.stringify(logged.slice(0, ACCESS_LIMIT)));
  return { ok: true as const, who };
}

export async function saveDecision(
  userId: string,
  bearerToken: string | undefined,
  token: string,
  text: string,
  status: "approved" | "rejected",
) {
  assertDev(userId, token);
  const owner = await ownerFromAuth({ userId, bearerToken });
  const path = sidePath(owner.ownerKey, "dev-learning.json");
  const rows = await readJson<Decision[]>(path, []);
  const list = Array.isArray(rows) ? rows : [];
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 400);
  const id = createHash("sha256").update(clean).digest("hex").slice(0, 12);
  const next = [{ id, text: clean, status, at: new Date().toISOString() }, ...list.filter((row) => row.id !== id)].slice(0, 80);
  await storageUpload(path, JSON.stringify(next));
  return { ok: true as const, learning: next };
}

function adviceKey(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
}

export async function rememberAdvice(
  userId: string,
  bearerToken: string | undefined,
  token: string,
  lines: string[],
) {
  assertDev(userId, token);
  const owner = await ownerFromAuth({ userId, bearerToken });
  const path = sidePath(owner.ownerKey, "dev-learning.json");
  const rows = await readJson<Decision[]>(path, []);
  let next = Array.isArray(rows) ? rows : [];
  for (const line of lines) {
    const clean = line.replace(/\s+/g, " ").trim().slice(0, 400);
    const key = adviceKey(clean);
    if (key.length < 8) continue;
    if (next.some((row) => adviceKey(row.text) === key)) continue;
    const id = createHash("sha256").update(clean).digest("hex").slice(0, 12);
    next = [{ id, text: clean, status: "seen", at: new Date().toISOString() }, ...next];
  }
  next = next.slice(0, 80);
  await storageUpload(path, JSON.stringify(next));
  return { ok: true as const, learning: next };
}

const stampedOwners = new Set<string>();

export async function stampSystemVersion(owner: ShopOwner): Promise<void> {
  if (stampedOwners.has(owner.ownerKey)) return;
  const markerPath = sidePath(owner.ownerKey, "dev-release.json");
  const marker = await readJson<{ cents?: number }>(markerPath, {});
  if (marker.cents === APP_VERSION_CENTS) {
    stampedOwners.add(owner.ownerKey);
    return;
  }
  const raw = await storageDownload(garageObjectPath(owner.ownerKey));
  const indexPath = sidePath(owner.ownerKey, "dev-versions.json");
  const current = await readJson<AppVersion[]>(indexPath, []);
  const list = Array.isArray(current) ? current : [];
  const previous = marker.cents && marker.cents > 0 ? marker.cents : VERSION_START;
  if (raw && !list.some((row) => row.cents === previous)) {
    const parsed = JSON.parse(raw) as { jobs?: unknown[]; customers?: unknown[] };
    const jobCount = Array.isArray(parsed.jobs) ? parsed.jobs.length : 0;
    const customerCount = Array.isArray(parsed.customers) ? parsed.customers.length : 0;
    if (jobCount + customerCount > 0) {
      const id = `v-${previous}-release`;
      const entry: AppVersion = {
        id,
        name: versionName(previous),
        cents: previous,
        note: `ก่อนอัปเดต ${APP_VERSION_NAME}`,
        at: new Date().toISOString(),
        jobCount,
        customerCount,
      };
      await storageUpload(sidePath(owner.ownerKey, `versions/${id}.json`), raw);
      await storageUpload(indexPath, JSON.stringify([entry, ...list].slice(0, 20)));
    }
  }
  await storageUpload(
    markerPath,
    JSON.stringify({ cents: APP_VERSION_CENTS, name: APP_VERSION_NAME, at: new Date().toISOString() }),
  );
  stampedOwners.add(owner.ownerKey);
}

export async function publishVersion(
  userId: string,
  bearerToken: string | undefined,
  token: string,
  note: string,
) {
  assertDev(userId, token);
  const owner = await ownerFromAuth({ userId, bearerToken });
  const raw = await storageDownload(garageObjectPath(owner.ownerKey));
  if (!raw) throw new Error("ยังไม่มีข้อมูลร้านให้บันทึกเป็นเวอร์ชัน");
  const parsed = JSON.parse(raw) as { jobs?: unknown[]; customers?: unknown[] };
  const jobCount = Array.isArray(parsed.jobs) ? parsed.jobs.length : 0;
  const customerCount = Array.isArray(parsed.customers) ? parsed.customers.length : 0;
  if (jobCount + customerCount === 0) throw new Error("ข้อมูลว่าง ยังไม่บันทึกเป็นเวอร์ชัน");
  const indexPath = sidePath(owner.ownerKey, "dev-versions.json");
  const current = await readJson<AppVersion[]>(indexPath, []);
  const list = Array.isArray(current) ? current : [];
  const cents = list.length ? Math.max(...list.map((row) => Number(row.cents) || VERSION_START)) + 1 : VERSION_START;
  const id = `v-${cents}-${Date.now()}`;
  const entry: AppVersion = {
    id,
    name: versionName(cents),
    cents,
    note: note.replace(/\s+/g, " ").trim().slice(0, 160),
    at: new Date().toISOString(),
    jobCount,
    customerCount,
  };
  await storageUpload(sidePath(owner.ownerKey, `versions/${id}.json`), raw);
  const versions = [entry, ...list].slice(0, 20);
  await storageUpload(indexPath, JSON.stringify(versions));
  return { ok: true as const, versions, currentVersion: entry.name };
}

export async function restoreVersion(
  userId: string,
  bearerToken: string | undefined,
  token: string,
  id: string,
  confirm: string,
) {
  assertDev(userId, token);
  const owner = await ownerFromAuth({ userId, bearerToken });
  const versions = await readJson<AppVersion[]>(sidePath(owner.ownerKey, "dev-versions.json"), []);
  const list = Array.isArray(versions) ? versions : [];
  const entry = list.find((row) => row.id === id);
  if (!entry) throw new Error("ไม่พบเวอร์ชันนี้");
  if (confirm.trim() !== entry.name) throw new Error("ยืนยันชื่อเวอร์ชันไม่ตรง");
  const raw = await storageDownload(sidePath(owner.ownerKey, `versions/${entry.id}.json`));
  if (!raw) throw new Error("ไฟล์เวอร์ชันหาย");
  const blob = JSON.parse(raw) as GarageBlob;
  if (!Array.isArray(blob.jobs) || !Array.isArray(blob.customers)) throw new Error("ไฟล์เวอร์ชันใช้ไม่ได้");
  await replaceGarageBlob(owner, blob);
  return { ok: true as const, name: entry.name, jobCount: blob.jobs.length, customerCount: blob.customers.length };
}

export async function adviseDev(
  userId: string,
  bearerToken: string | undefined,
  token: string,
  summary: string,
) {
  assertDev(userId, token);
  const owner = await ownerFromAuth({ userId, bearerToken });
  const learning = await readJson<Decision[]>(sidePath(owner.ownerKey, "dev-learning.json"), []);
  const memory = (Array.isArray(learning) ? learning : [])
    .slice(0, 30)
    .map((row) => `${row.status === "approved" ? "อนุมัติ" : row.status === "rejected" ? "ไม่อนุมัติ" : "เคยเสนอแล้ว"}: ${row.text}`)
    .join("\n");
  const key = env("XAI_API_KEY");
  if (!key) return { ok: false as const, reason: "no-key" as const, text: "" };
  const model = env("XAI_MODEL") || "grok-4-1-fast-non-reasoning";
  const res = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        {
          role: "system",
          content:
            "คุณเป็นที่ปรึกษาให้ผู้พัฒนาโปรแกรมอู่ซ่อมรถภาษาไทย ตอบเป็นภาษาไทย เป็นข้อสั้น ไม่เกิน 6 ข้อ แต่ละข้อขึ้นต้นด้วย - ห้ามแต่งข้อมูลลูกค้า ห้ามเสนอซ้ำข้อความที่เคยเสนอ อนุมัติ หรือไม่อนุมัติแล้ว แม้จะเขียนใหม่เล็กน้อย ถ้าไม่มีเรื่องใหม่ให้ตอบว่า - ไม่มีข้อเสนอใหม่",
        },
        {
          role: "user",
          content: `${summary.slice(0, 3500)}\n\nความจำจากการอนุมัติครั้งก่อน:\n${memory || "ยังไม่มี"}`,
        },
      ],
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    return { ok: false as const, reason: "api" as const, text: text.slice(0, 180) };
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = data.choices?.[0]?.message?.content?.trim() || "";
  return { ok: true as const, reason: "ok" as const, text };
}
