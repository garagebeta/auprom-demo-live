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

export type Action =
  | "read"
  | "write"
  | "qc"
  | "money"
  | "money_read"
  | "admin"
  | "owner"
  | "stock"
  | "stock_read"
  | "job_save"
  | "books";

/** กลุ่มบทบาทต่อการกระทำ — ต้องตรงกับ r_* ใน migration */
export const ROLE_GROUPS: Record<Action, readonly Role[]> = {
  read: ROLES,
  write: ["owner", "manager", "creator", "accountant", "advisor"],
  qc: ["owner", "manager", "creator", "accountant", "advisor", "qc_inspector"],
  money: ["owner", "manager", "creator", "accountant"],
  money_read: ["owner", "manager", "creator", "accountant", "advisor", "viewer"],
  admin: ["owner", "manager", "creator"],
  owner: ["owner"],
  // สต็อก (stock_items / stock_moves / ตัดสต็อกจากใบงาน / รายงานสต็อก): เขียนได้เฉพาะเจ้าของ/ผู้จัดการ/เสมียน
  // อ่านอย่างเดียว: viewer, creator, บัญชี, ผู้ตรวจ QC ; ช่าง-ผู้รับเหมาห้ามแตะทั้งอ่านและเขียน — ต้องตรง r_stock_w / r_stock_r ใน migration
  stock: ["owner", "manager", "advisor"],
  stock_read: ["owner", "manager", "advisor", "viewer", "creator", "accountant", "qc_inspector"],
  // บันทึกทีละใบงาน (app_save_job): ทุกบทบาทยกเว้น viewer — ช่าง/ผู้รับเหมาเฉพาะใบที่มอบหมาย (DB ตรวจด้วย has_job_read)
  job_save: ["owner", "manager", "creator", "accountant", "advisor", "qc_inspector", "mechanic", "contractor"],
  // สมุดบัญชี (/accounts): สรุปรายรับ-ต้นทุน-กำไรทั้งอู่ — เฉพาะเจ้าของ ผู้จัดการ และบัญชี
  books: ["owner", "manager", "accountant"],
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

/** บันทึกข้อมูลอู่/ใบงานในโหมดหลายอู่: กลุ่ม write หรือผู้ตรวจ QC — ช่าง ผู้รับเหมา และผู้ชม (viewer) ไม่รวม */
export function canWriteGarage(dir: TenantDirectory, garageId: string, branchId: string | null = null): boolean {
  return can(dir, garageId, branchId, "write") || can(dir, garageId, branchId, "qc");
}

/** บันทึกใบงานทีละใบ / อัปโหลดรูปของใบงาน: ทุกบทบาทยกเว้น viewer (ช่าง/ผู้รับเหมาถูกจำกัดใบที่เห็นใน DB) */
export function canSaveJob(dir: TenantDirectory, garageId: string, branchId: string | null = null): boolean {
  return can(dir, garageId, branchId, "job_save");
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

// ───────────────────────── สต็อก: ช่างห้ามแตะ ─────────────────────────
// สต็อกของโหมดไฟล์ (garage.json) อยู่ใน shop.stockItems / shop.stockMoves ฝั่งเซิร์ฟเวอร์จึงต้อง
// "ตัดทิ้งตอนอ่าน" และ "คงของเดิมตอนเขียน" ให้บทบาทที่ไม่มีสิทธิ์ (ฝั่ง DB ใช้ RLS ชุดเดียวกัน)

export type StockAccess = { read: boolean; write: boolean };

export function stockAccess(dir: TenantDirectory | null, garageId: string | null | undefined): StockAccess {
  // โหมดเดิม (ไม่มีไฟล์สิทธิ์) = ทำงานเหมือนเดิมทุกอย่าง
  if (!dir || !garageId) return { read: true, write: true };
  return { read: can(dir, garageId, null, "stock_read"), write: can(dir, garageId, null, "stock") };
}

/**
 * บัญชี (เอกสารขาย/รับชำระ/รายงานเงิน) — เฉพาะโหมดหลายอู่ ; ต้องตรง _acct_guard ใน migration
 * read = money_read (ช่าง/ผู้รับเหมา/ผู้ตรวจ QC ไม่เห็น) ; issue = write ; owner = ตั้งค่าภาษีของอู่
 */
export type AcctAccess = { read: boolean; issue: boolean; owner: boolean };
export function acctAccess(dir: TenantDirectory | null, garageId: string | null | undefined): AcctAccess {
  if (!dir || !garageId) return { read: false, issue: false, owner: false };
  return { read: can(dir, garageId, null, "money_read"), issue: can(dir, garageId, null, "write"), owner: can(dir, garageId, null, "owner") };
}

/** สมุดบัญชีรายวัน: โหมดเดิมเห็นได้ ; โหมดหลายอู่เห็นเฉพาะเจ้าของ ผู้จัดการ และบัญชี */
export function booksAccess(dir: TenantDirectory | null, garageId: string | null | undefined): boolean {
  if (!dir || !garageId) return true;
  return can(dir, garageId, null, "books");
}

type StockShop = { stockItems?: unknown[]; stockMoves?: unknown[] };

/** ตัดสต็อกออกจากข้อมูลร้านที่จะส่งให้ผู้ใช้ที่ไม่มีสิทธิ์อ่าน */
export function redactStock<S extends StockShop>(shop: S, access: StockAccess): S {
  if (access.read) return shop;
  return { ...shop, stockItems: [], stockMoves: [] };
}

/** ผู้ที่เขียนสต็อกไม่ได้: ใช้สต็อกที่เก็บอยู่เดิมเสมอ ไม่ว่าเครื่องจะส่งอะไรมา (กันทั้งแก้ ลบ และล้าง) */
export function keepStoredStock<S extends StockShop>(next: S, stored: StockShop | null | undefined, access: StockAccess): S {
  if (access.write) return next;
  return { ...next, stockItems: stored?.stockItems, stockMoves: stored?.stockMoves };
}

export function assertCanStock(dir: TenantDirectory | null, garageId: string | null | undefined, mode: "read" | "write"): void {
  if (!dir || !garageId) return;
  if (!can(dir, garageId, null, mode === "write" ? "stock" : "stock_read")) {
    throw new TenantError("forbidden", "ไม่มีสิทธิ์ใช้สต็อก");
  }
}

// ───────────────────────── ผู้ดูแลแพลตฟอร์ม (ผู้สร้างอู่) ─────────────────────────
// ไม่ผูกกับอู่ใด: มีเฉพาะเจ้าของระบบและผู้ร่วมดูแล (พีท) — ตรงกับตาราง platform_admins ใน DB
// เจ้าของอู่ทำได้แค่เพิ่มสาขา/พนักงานในอู่ตัวเอง สร้างอู่ใหม่ไม่ได้

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return EMAIL_RE.test(v) ? v : null;
}

/** อ่านรายชื่อผู้ดูแลแพลตฟอร์มอย่างระวัง: ข้อมูลเสีย/รูปแบบผิด = ไม่มีใครเป็น (fail-closed) */
export function parsePlatformAdmins(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? (raw as { emails?: unknown }).emails : null;
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const item of list) {
    const e = normalizeEmail(item);
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

export function isPlatformAdmin(admins: readonly string[], email: string | null | undefined): boolean {
  const e = normalizeEmail(email);
  return e !== null && admins.includes(e);
}

export function assertPlatformAdmin(admins: readonly string[], email: string | null | undefined): void {
  if (!isPlatformAdmin(admins, email)) {
    throw new TenantError("forbidden", "เฉพาะผู้ดูแลระบบเท่านั้นที่สร้างอู่ใหม่ได้");
  }
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

export function normalizeSlug(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return SLUG_RE.test(v) ? v : null;
}

/** เพิ่มอู่ + สิทธิ์เจ้าของลงรายชื่อสิทธิ์ของผู้ใช้ (ไม่แก้ของเดิม ไม่ซ้ำ) */
export function withGarageMembership(
  dir: TenantDirectory | null,
  ref: GarageRef,
  membership: Omit<Membership, "garageId">,
): TenantDirectory {
  const base: TenantDirectory = dir ?? { memberships: [], garages: [] };
  const garages = base.garages.some((g) => g.garageId === ref.garageId)
    ? base.garages.map((g) => (g.garageId === ref.garageId ? { ...g, ...ref } : g))
    : [...base.garages, ref];
  const dup = base.memberships.some(
    (m) => m.garageId === ref.garageId && m.branchId === membership.branchId && m.role === membership.role,
  );
  const memberships = dup
    ? base.memberships.map((m) =>
        m.garageId === ref.garageId && m.branchId === membership.branchId && m.role === membership.role
          ? { ...m, active: membership.active }
          : m,
      )
    : [...base.memberships, { garageId: ref.garageId, ...membership }];
  return { garages, memberships };
}

/** เจ้าของอู่เพิ่มพนักงานในอู่ตัวเองเท่านั้น: ผู้เรียกต้องเป็น owner ของอู่นั้น, ห้ามตั้งเป็น owner ผ่านทางนี้ */
export function assertCanAddStaff(dir: TenantDirectory, garageId: string, role: Role): void {
  assertCan(dir, garageId, null, "owner");
  if (role === "owner") throw new TenantError("forbidden", "การตั้งเจ้าของอู่เพิ่มต้องทำโดยผู้ดูแลระบบ");
  if (!ROLES.includes(role)) throw new TenantError("forbidden", "บทบาทไม่ถูกต้อง");
}

/** cookie อู่ล่าสุด (ตั้งหลังเลือกอู่) — ค่าถูกตรวจซ้ำทุกคำขอด้วย resolveActiveGarage จึงปลอมสิทธิ์ไม่ได้ */
export function garageCookieSetting(garageId: string): {
  name: string;
  value: string;
  options: { path: "/"; maxAge: number; sameSite: "lax"; httpOnly: true; secure: true };
} {
  if (!isGarageId(garageId)) throw new TenantError("forbidden", "รหัสอู่ไม่ถูกต้อง");
  return {
    name: GARAGE_COOKIE,
    value: garageId,
    options: { path: "/", maxAge: 31536000, sameSite: "lax", httpOnly: true, secure: true },
  };
}

/** ที่เก็บไฟล์ของ ownerKey: อู่หลายอู่ → garages/<id> (ตรงกับที่สคริปต์คัดลอกรูปวางไว้) ; โหมดเดิม → shops/<key> */
export function storageFolderFor(ownerKey: string, legacyFolder: (key: string) => string): string {
  const id = garageIdFromOwnerKey(ownerKey);
  return id ? garageStorageFolder(id) : legacyFolder(ownerKey);
}
