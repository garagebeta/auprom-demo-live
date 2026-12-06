/**
 * ชื่อเครื่อง (device seat) และบันทึกการเข้าใช้ของแต่ละอู่ — server-only
 * เก็บเป็นไฟล์ข้างอู่ (device-seats.json / dev-access.json) ที่คอนโซล Developer แยก (console/) อ่านและแก้ได้
 * แอปอู่ไม่มีหน้า Developer แล้ว: ชื่อ "ผู้สร้าง" ผูกกับเครื่องได้เฉพาะบัญชีที่ล็อกอินเป็นผู้ดูแลแพลตฟอร์มเท่านั้น (ไม่มีรหัสแยก)
 */
import { garageObjectPath, ownerFromAuth, type ShopOwner } from "@/lib/garage-cloud.server";
import { storageDownload, storageUpload } from "@/lib/object-storage.server";
import { clientIp } from "@/lib/client-ip.server";
import { mtEnabled, mtIsPlatformAdmin } from "@/lib/mt/mt-db.server";

const ACCESS_LIMIT = 200;

export type AccessRow = { ip: string; at: string; who: string; deviceId?: string };
export type DeviceSeat = { ip: string; deviceId: string; name: string; nick: string; at: string };

function sidePath(ownerKey: string, name: string): string {
  return garageObjectPath(ownerKey).replace(/garage\.json$/, name);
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

export function seatLabel(seat: { name: string; nick: string }): string {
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

/** ชื่อผู้สร้างที่อ้างมา ต้องตรงกับชื่อที่ผูกกับเครื่องนี้ไว้แล้ว (ผูกได้เฉพาะผู้ดูแลแพลตฟอร์ม) */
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

async function isPlatformAdmin(owner: ShopOwner): Promise<boolean> {
  try {
    if (mtEnabled()) return await mtIsPlatformAdmin({ userId: owner.userId, email: owner.email });
    const { loadPlatformAdmins } = await import("@/lib/tenant-admin.server");
    const { isPlatformAdmin: listed } = await import("@/lib/tenant/tenant");
    return listed(await loadPlatformAdmins(), owner.email);
  } catch {
    return false;
  }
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

export async function saveDeviceSeat(userId: string, bearerToken: string | undefined, deviceId: string, name: string, nick: string) {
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
  if (creators.has(staff) && !(await isPlatformAdmin(owner))) {
    return { ok: false as const, reason: "creatorOnly" as const };
  }
  const seat: DeviceSeat = { ip, deviceId: mark, name: staff, nick: label, at: new Date().toISOString() };
  const next = [seat, ...list.filter((row) => row.deviceId !== mark)].slice(0, 200);
  await writeSeats(owner, next);
  return { ok: true as const, seat: { name: staff, nick: label } };
}
