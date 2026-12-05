/**
 * งานจัดการอู่ฝั่งเซิร์ฟเวอร์ (โหมดไฟล์ของ demo): เลือกอู่หลังล็อกอิน, สร้างอู่ (ผู้ดูแลแพลตฟอร์มเท่านั้น),
 * เพิ่มพนักงานในอู่ตัวเอง (เจ้าของอู่)
 * กติกาเดียวกับ create_garage() / has_access() ใน migration ของ schema หลายอู่
 */
import { randomUUID } from "node:crypto";
import { getRequest, setCookie } from "@tanstack/react-start/server";
import { storageCreate, storageDownload, storageUpload } from "@/lib/object-storage.server";
import {
  assertCanAddStaff,
  assertPlatformAdmin,
  garageCookieSetting,
  isPlatformAdmin,
  normalizeEmail,
  normalizeSlug,
  parsePlatformAdmins,
  requestedGarageFrom,
  resolveActiveGarage,
  selectableGarages,
  TenantError,
  withGarageMembership,
  type GarageRef,
  type Role,
  type TenantDirectory,
} from "@/lib/tenant/tenant";
import { identityFromAuth, loadTenantDirectory, tenantDirectoryPath, type AuthIdentity } from "@/lib/garage-cloud.server";

const ADMINS_PATH = "tenancy/platform-admins.json";
let chain: Promise<unknown> = Promise.resolve();

/** เขียนไฟล์สิทธิ์ทีละคำขอ (อ่าน-แก้-เขียน) ภายในเครื่องเซิร์ฟเวอร์เดียว */
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const run = chain.catch(() => undefined).then(work);
  chain = run;
  return run;
}

/** ผู้ดูแลแพลตฟอร์ม = อีเมลใน PLATFORM_ADMIN_EMAILS (ตั้งตอนติดตั้ง) รวมกับไฟล์ tenancy/platform-admins.json */
export async function loadPlatformAdmins(): Promise<string[]> {
  const fromEnv = parsePlatformAdmins((process.env.PLATFORM_ADMIN_EMAILS ?? "").split(/[,\s]+/).filter(Boolean));
  let fromFile: string[] = [];
  try {
    const raw = await storageDownload(ADMINS_PATH);
    if (raw) fromFile = parsePlatformAdmins(JSON.parse(raw));
  } catch {
    fromFile = [];
  }
  return [...new Set([...fromEnv, ...fromFile])];
}

export type GaragePicker = {
  email: string | null;
  platformAdmin: boolean;
  /** อู่ที่เลือกได้ */
  garages: GarageRef[];
  /** อู่ที่ใช้งานอยู่ตอนนี้ (null = ต้องเลือก) */
  activeGarageId: string | null;
  /** บัญชีนี้ยังเป็นโหมดเดิม (ไม่มีไฟล์สิทธิ์): ไม่ต้องเลือกอู่ */
  legacy: boolean;
};

function currentHeaders(): { get(name: string): string | null } | null {
  try {
    return getRequest().headers;
  } catch {
    return null;
  }
}

export async function pickerFor(identity: AuthIdentity): Promise<GaragePicker> {
  const admins = await loadPlatformAdmins();
  const platformAdmin = isPlatformAdmin(admins, identity.email);
  const dir = await loadTenantDirectory(identity.email);
  if (!dir) return { email: identity.email, platformAdmin, garages: [], activeGarageId: null, legacy: true };
  const h = currentHeaders();
  const { requested, remembered } = h ? requestedGarageFrom(h) : { requested: null, remembered: null };
  const picked = resolveActiveGarage(dir, requested, remembered);
  return {
    email: identity.email,
    platformAdmin,
    garages: selectableGarages(dir),
    activeGarageId: picked.ok ? picked.garageId : null,
    legacy: false,
  };
}

export async function listMyGarages(context: { userId: string; bearerToken?: string }): Promise<GaragePicker> {
  return pickerFor(await identityFromAuth(context));
}

/** เลือกอู่: ต้องเป็นสมาชิกที่ใช้งานอยู่ ไม่ใช่ = ปฏิเสธ ; สำเร็จแล้วจำไว้ใน cookie (ตรวจซ้ำทุกคำขอ) */
export async function chooseGarage(
  context: { userId: string; bearerToken?: string },
  garageId: string,
): Promise<GaragePicker> {
  const identity = await identityFromAuth(context);
  const dir = await loadTenantDirectory(identity.email);
  if (!dir) throw new TenantError("forbidden", "บัญชีนี้ยังไม่มีอู่หลายอู่");
  const picked = resolveActiveGarage(dir, garageId, null);
  if (!picked.ok) throw new TenantError("forbidden", "บัญชีนี้ไม่มีสิทธิ์ในอู่ที่เลือก");
  const cookie = garageCookieSetting(picked.garageId);
  setCookie(cookie.name, cookie.value, cookie.options);
  return {
    email: identity.email,
    platformAdmin: isPlatformAdmin(await loadPlatformAdmins(), identity.email),
    garages: selectableGarages(dir),
    activeGarageId: picked.garageId,
    legacy: false,
  };
}

async function writeDirectory(email: string, dir: TenantDirectory): Promise<void> {
  await storageUpload(tenantDirectoryPath(email), JSON.stringify(dir), "application/json");
}

/** สร้างอู่ใหม่ — เฉพาะผู้ดูแลแพลตฟอร์ม ; เจ้าของอู่คนแรกคืออีเมลที่ระบุ (ค่าเริ่มต้น = ผู้สร้าง) */
export async function createGarage(
  context: { userId: string; bearerToken?: string },
  input: { slug: string; name: string; ownerEmail?: string },
): Promise<GarageRef> {
  const identity = await identityFromAuth(context);
  assertPlatformAdmin(await loadPlatformAdmins(), identity.email);
  const slug = normalizeSlug(input.slug);
  if (!slug) throw new TenantError("forbidden", "ชื่อย่ออู่ต้องเป็น a-z 0-9 และ - เท่านั้น");
  const name = input.name.trim();
  if (!name) throw new TenantError("forbidden", "ต้องใส่ชื่ออู่");
  const ownerEmail = normalizeEmail(input.ownerEmail ?? identity.email);
  if (!ownerEmail) throw new TenantError("forbidden", "อีเมลเจ้าของอู่ไม่ถูกต้อง");
  const ref: GarageRef = { garageId: randomUUID(), slug, name, status: "active" };
  // จองชื่อย่อแบบ "สร้างได้ครั้งเดียว" — ซ้ำ = error ไม่ทับของเดิม
  try {
    await storageCreate(`tenancy/slugs/${slug}.txt`, ref.garageId, "text/plain");
  } catch {
    throw new TenantError("forbidden", "ชื่อย่ออู่นี้ถูกใช้แล้ว");
  }
  await storageUpload(
    `tenancy/garages/${ref.garageId}.json`,
    JSON.stringify({ ...ref, createdBy: identity.email, createdAt: new Date().toISOString() }),
    "application/json",
  );
  await serialized(async () => {
    const dir = await loadTenantDirectory(ownerEmail);
    await writeDirectory(ownerEmail, withGarageMembership(dir, ref, { branchId: null, role: "owner", active: true }));
  });
  return ref;
}

/** เจ้าของอู่เพิ่มพนักงานในอู่ตัวเอง (ไม่ตั้ง owner เพิ่ม ไม่ข้ามไปอู่อื่น) */
export async function addStaff(
  context: { userId: string; bearerToken?: string },
  input: { garageId: string; email: string; role: Role },
): Promise<void> {
  const identity = await identityFromAuth(context);
  const actorDir = await loadTenantDirectory(identity.email);
  if (!actorDir) throw new TenantError("forbidden", "ไม่มีสิทธิ์ทำรายการนี้");
  assertCanAddStaff(actorDir, input.garageId, input.role);
  const email = normalizeEmail(input.email);
  if (!email) throw new TenantError("forbidden", "อีเมลพนักงานไม่ถูกต้อง");
  const ref = actorDir.garages.find((g) => g.garageId === input.garageId);
  if (!ref) throw new TenantError("forbidden", "ไม่พบอู่");
  await serialized(async () => {
    const dir = await loadTenantDirectory(email);
    await writeDirectory(email, withGarageMembership(dir, ref, { branchId: null, role: input.role, active: true }));
  });
}
