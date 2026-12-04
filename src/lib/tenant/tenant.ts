/**
 * การแยกข้อมูลรายอู่ (multi-tenant) ฝั่งเซิร์ฟเวอร์ — กติกาเดียวกับ RLS ใน
 * migration ของ schema หลายอู่ (templates/auprom_mt.sql.tpl — ดู docs/multi-tenant-design.md)
 *
 * หลัก: ผู้ใช้หนึ่งคนอยู่ได้หลายอู่ และหลายบทบาทต่ออู่/สาขา
 * อู่ที่ใช้งานอยู่ (active garage) มาจากการเลือกของผู้ใช้ (header x-garage-id / cookie)
 * แต่ต้องเป็นอู่ที่ผู้ใช้เป็นสมาชิกเท่านั้น ไม่ตรง = ปฏิเสธ (fail-closed) ไม่เดาให้เอง
 * ไฟล์นี้ไม่มี import ภายนอก เพื่อให้ทดสอบได้ด้วย node --test โดยตรง
 */

export const ROLES = [
  "owner",
  "manager",
  "creator",
  "accountant",
  "advisor",
  "qc_inspector",
  "mechanic",
  "contractor",
  "viewer",
] as const;
export type Role = (typeof ROLES)[number];

export type Action = "read" | "write" | "qc" | "money" | "money_read" | "admin" | "owner";

/** กลุ่มบทบาทต่อการกระทำ — ต้องตรงกับ r_* ใน migration */
export const ROLE_GROUPS: Record<Action, readonly Role[]> = {
  read: ROLES,
  write: ["owner", "manager", "creator", "accountant", "advisor"],
  qc: ["owner", "manager", "creator", "accountant", "advisor", "qc_inspector"],
  money: ["owner", "manager", "creator", "accountant"],
  money_read: ["owner", "manager", "creator", "accountant", "advisor", "viewer"],
  admin: ["owner", "manager", "creator"],
  owner: ["owner"],
};

export const CREW_ROLES: readonly Role[] = ["mechanic", "contractor"];
export const GARAGE_HEADER = "x-garage-id";
export const GARAGE_COOKIE = "auprom_garage";

export type Membership = {
  garageId: string;
  /** null = ทุกสาขาของอู่นั้น */
  branchId: string | null;
  role: Role;
  active: boolean;
};

export type GarageRef = {
  garageId: string;
  slug: string;
  name: string;
  status: "active" | "suspended" | "closed";
};

export type TenantDirectory = {
  memberships: Membership[];
  garages: GarageRef[];
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isGarageId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** อ่านไฟล์รายชื่อสิทธิ์อย่างระวัง: แถวที่รูปแบบผิดถูกทิ้ง (ไม่ให้สิทธิ์เกินจากข้อมูลเสีย) */
export function parseDirectory(raw: unknown): TenantDirectory | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as { memberships?: unknown; garages?: unknown };
  if (!Array.isArray(obj.memberships)) return null;
  const memberships: Membership[] = [];
  for (const item of obj.memberships) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    if (!isGarageId(m.garageId) || !isRole(m.role)) continue;
    const branchId = m.branchId == null ? null : isGarageId(m.branchId) ? m.branchId : undefined;
    if (branchId === undefined) continue;
    if (m.role === "owner" && branchId !== null) continue;
    memberships.push({ garageId: m.garageId, branchId, role: m.role, active: m.active !== false });
  }
  const garages: GarageRef[] = [];
  for (const item of Array.isArray(obj.garages) ? obj.garages : []) {
    if (!item || typeof item !== "object") continue;
    const g = item as Record<string, unknown>;
    if (!isGarageId(g.garageId)) continue;
    const status = g.status === "suspended" || g.status === "closed" ? g.status : "active";
    garages.push({
      garageId: g.garageId,
      slug: typeof g.slug === "string" ? g.slug : "",
      name: typeof g.name === "string" ? g.name : "",
      status,
    });
  }
  return { memberships, garages };
}

function garageActive(dir: TenantDirectory, garageId: string): boolean {
  const g = dir.garages.find((x) => x.garageId === garageId);
  // อู่ที่ไม่มีข้อมูลสถานะถือว่าใช้งานได้ (ตรงกับค่าเริ่มต้น 'active' ใน DB)
  return !g || g.status === "active";
}

/** อู่ที่ผู้ใช้เลือกได้ (มีสิทธิ์ที่ใช้งานอยู่ และอู่ไม่ถูกระงับ) เรียงตามชื่อ */
export function selectableGarages(dir: TenantDirectory): GarageRef[] {
  const ids = [...new Set(dir.memberships.filter((m) => m.active).map((m) => m.garageId))].filter((id) =>
    garageActive(dir, id),
  );
  return ids
    .map((id) => dir.garages.find((g) => g.garageId === id) ?? { garageId: id, slug: "", name: "", status: "active" as const })
    .sort((a, b) => a.name.localeCompare(b.name, "th") || a.garageId.localeCompare(b.garageId));
}

export type ActiveGarageResult =
  | { ok: true; garageId: string; source: "requested" | "remembered" | "only" }
  | { ok: false; reason: "no-membership" | "not-member" | "choose"; choices: GarageRef[] };

/**
 * เลือกอู่ที่ใช้งาน
 * - requested (header/พารามิเตอร์ของคำขอนี้): ต้องเป็นสมาชิก ไม่งั้นปฏิเสธทันที (ไม่ตกไปใช้อู่อื่น)
 * - remembered (cookie ครั้งก่อน): ใช้ถ้ายังเป็นสมาชิก ไม่งั้นข้าม
 * - มีอู่เดียว: ใช้อู่นั้น  - หลายอู่และไม่ได้เลือก: ให้ผู้ใช้เลือก
 */
export function resolveActiveGarage(
  dir: TenantDirectory,
  requested?: string | null,
  remembered?: string | null,
): ActiveGarageResult {
  const choices = selectableGarages(dir);
  if (choices.length === 0) return { ok: false, reason: "no-membership", choices };
  const allowed = new Set(choices.map((g) => g.garageId));
  const req = requested?.trim();
  if (req) {
    return allowed.has(req)
      ? { ok: true, garageId: req, source: "requested" }
      : { ok: false, reason: "not-member", choices };
  }
  const mem = remembered?.trim();
  if (mem && allowed.has(mem)) return { ok: true, garageId: mem, source: "remembered" };
  if (choices.length === 1) return { ok: true, garageId: choices[0].garageId, source: "only" };
  return { ok: false, reason: "choose", choices };
}

function rolesIn(dir: TenantDirectory, garageId: string, branchId: string | null): Role[] {
  if (!garageActive(dir, garageId)) return [];
  return dir.memberships
    .filter((m) => m.active && m.garageId === garageId && (branchId === null || m.branchId === null || m.branchId === branchId))
    .map((m) => m.role);
}

/** ตรวจสิทธิ์แบบเดียวกับ has_access() ใน DB (branchId null = ข้อมูลระดับอู่) */
export function can(dir: TenantDirectory, garageId: string, branchId: string | null, action: Action): boolean {
  const roles = rolesIn(dir, garageId, branchId);
  return roles.some((r) => ROLE_GROUPS[action].includes(r));
}

/** ช่าง/ผู้รับเหมาที่ไม่มีบทบาทอื่น: เห็นเฉพาะใบงานที่มอบหมายให้ตัวเอง */
export function isCrewOnly(dir: TenantDirectory, garageId: string, branchId: string | null = null): boolean {
  const roles = rolesIn(dir, garageId, branchId);
  return roles.length > 0 && roles.every((r) => CREW_ROLES.includes(r));
}

/** ตรงกับ has_job_read(): assignedUserIds = ผู้ใช้ที่ผูกกับ staff ใน job_assignments */
export function canReadJob(
  dir: TenantDirectory,
  userId: string,
  job: { garageId: string; branchId: string; assignedUserIds: readonly string[] },
): boolean {
  const roles = rolesIn(dir, job.garageId, job.branchId);
  if (roles.some((r) => !CREW_ROLES.includes(r))) return true;
  return roles.length > 0 && job.assignedUserIds.includes(userId);
}

export class TenantError extends Error {
  readonly code: "forbidden" | "cross-tenant" | "choose-garage";
  constructor(code: TenantError["code"], message: string) {
    super(message);
    this.name = "TenantError";
    this.code = code;
  }
}

/** กันข้อมูลข้ามอู่ก่อนเขียน: ทุกแถวต้องมี garageId ตรงกับอู่ที่ใช้งาน */
export function assertSameGarage<T extends { garageId?: string | null }>(rows: readonly T[], garageId: string): void {
  for (const row of rows) {
    if (row.garageId !== garageId) {
      throw new TenantError("cross-tenant", "ข้อมูลไม่ใช่ของอู่ที่เลือกอยู่");
    }
  }
}

export function assertCan(dir: TenantDirectory, garageId: string, branchId: string | null, action: Action): void {
  if (!can(dir, garageId, branchId, action)) {
    throw new TenantError("forbidden", "ไม่มีสิทธิ์ทำรายการนี้ในอู่/สาขานี้");
  }
}

/** ownerKey ของอู่ (ใช้แทน email:<อีเมล> เมื่อผู้ใช้มีสิทธิ์รายอู่) → โฟลเดอร์ไฟล์แยกตามอู่ */
export function tenantOwnerKey(garageId: string): string {
  if (!isGarageId(garageId)) throw new TenantError("forbidden", "รหัสอู่ไม่ถูกต้อง");
  return `garage:${garageId}`;
}

export function garageIdFromOwnerKey(ownerKey: string): string | null {
  const id = ownerKey.startsWith("garage:") ? ownerKey.slice("garage:".length) : "";
  return isGarageId(id) ? id : null;
}

/** โฟลเดอร์ใน Storage ของอู่ (ตรงกับ check media_path_in_garage) */
export function garageStorageFolder(garageId: string): string {
  if (!isGarageId(garageId)) throw new TenantError("forbidden", "รหัสอู่ไม่ถูกต้อง");
  return `garages/${garageId}`;
}

/**
 * ค่าที่ต้องตั้งใน transaction ก่อน query ตาราง multi-tenant ด้วย connection ของเซิร์ฟเวอร์
 * (เทียบเท่าที่ฐานข้อมูลตั้งให้เองเมื่อเรียกผ่าน PostgREST + header x-garage-id)
 * ใช้: select set_config('request.jwt.claims', $1, true), set_config('app.garage_id', $2, true)
 */
export function dbSessionSettings(authUserId: string, garageId: string): { sql: string; params: [string, string] } {
  if (!isGarageId(authUserId) || !isGarageId(garageId)) throw new TenantError("forbidden", "รหัสผู้ใช้/อู่ไม่ถูกต้อง");
  return {
    sql: "select set_config('request.jwt.claims', $1, true), set_config('app.garage_id', $2, true)",
    params: [JSON.stringify({ sub: authUserId, role: "authenticated" }), garageId],
  };
}

/** อ่านอู่ที่เลือกจาก header ก่อน แล้วค่อย cookie */
export function requestedGarageFrom(headers: { get(name: string): string | null }): {
  requested: string | null;
  remembered: string | null;
} {
  const header = headers.get(GARAGE_HEADER)?.trim() || null;
  const cookie = headers.get("cookie") ?? "";
  const match = cookie.split(/;\s*/).find((part) => part.startsWith(`${GARAGE_COOKIE}=`));
  const remembered = match ? decodeURIComponent(match.slice(GARAGE_COOKIE.length + 1)).trim() || null : null;
  return { requested: header, remembered };
}

/**
 * ผูกเจ้าของข้อมูล (ShopOwner) เข้ากับอู่ที่เลือก
 * dir = null → โหมดเดิม (คืนค่าเดิม)  ; มีไฟล์สิทธิ์แต่เลือกไม่ได้/ไม่ใช่สมาชิก → TenantError (fail-closed)
 */
export function scopeOwnerToGarage<T extends { ownerKey: string }>(
  base: T,
  dir: TenantDirectory | null,
  headers: { get(name: string): string | null } | null,
): T & { garageId?: string; tenant?: TenantDirectory } {
  if (!dir) return base;
  const { requested, remembered } = headers ? requestedGarageFrom(headers) : { requested: null, remembered: null };
  const picked = resolveActiveGarage(dir, requested, remembered);
  if (!picked.ok) {
    throw new TenantError(
      "choose-garage",
      picked.reason === "choose" ? "กรุณาเลือกอู่ก่อน" : "บัญชีนี้ไม่มีสิทธิ์ในอู่ที่เลือก",
    );
  }
  return { ...base, ownerKey: tenantOwnerKey(picked.garageId), garageId: picked.garageId, tenant: dir };
}
