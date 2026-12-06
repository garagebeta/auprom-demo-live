/**
 * ตัวเชื่อมแอป ↔ schema หลายอู่ (เช่น auprom_mt_demo) — server-only
 * ทุกคำขอ: หนึ่งธุรกรรม, SET LOCAL ROLE <rls role>, claims ของผู้ใช้, อู่ที่เลือก → RLS ของฐานข้อมูลเป็นตัวบังคับสิทธิ์
 */
import { withTransaction } from "@/lib/db";
import type { GarageRef, Membership, Role, TenantDirectory } from "@/lib/tenant/tenant";
import { ROLES } from "@/lib/tenant/tenant";
import { claimsFor, mtConfigFrom, q, type MtConfig } from "@/lib/mt/mt-config";

export type MtIdentity = { userId: string; email: string | null };
type Query = <R = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<R[]>;

let cached: MtConfig | null | undefined;
export function mtConfig(): MtConfig | null {
  if (cached === undefined) cached = mtConfigFrom(process.env);
  return cached;
}
export function mtEnabled(): boolean {
  return mtConfig() !== null;
}

function cfg(): MtConfig {
  const c = mtConfig();
  if (!c) throw new Error("ยังไม่ได้ตั้ง MT_SCHEMA");
  return c;
}

export class MtConflictError extends Error {
  constructor() {
    super("CONFLICT");
  }
}

/** ข้อความ error จากฐานข้อมูล (ภาษาไทยจาก raise exception) → error ของแอป */
function mapError(err: unknown): never {
  const e = err as { code?: string; message?: string };
  if (e?.code === "40001") throw new MtConflictError();
  if (e?.code === "42501") throw new Error(e.message || "ไม่มีสิทธิ์");
  throw err instanceof Error ? err : new Error(String(err));
}

export async function asUser<T>(who: MtIdentity, garageId: string | null, fn: (query: Query, schema: string) => Promise<T>): Promise<T> {
  const c = cfg();
  try {
    return await withTransaction(async (query) => {
      await query(`set local role ${q(c.role)}`);
      await query("select set_config('request.jwt.claims', $1, true), set_config('app.garage_id', $2, true)", [
        claimsFor(who.userId, who.email),
        garageId ?? "",
      ]);
      return fn(query, q(c.schema));
    });
  } catch (err) {
    mapError(err);
  }
}

/** ผูกบัญชี better-auth (อีเมลที่ยืนยันแล้ว) กับ app_users ครั้งแรก */
export async function ensureMtUser(who: MtIdentity): Promise<void> {
  if (!who.email) return;
  await asUser(who, null, async (query, s) => {
    await query(`select ${s}.ensure_app_user(($1::jsonb ->> 'sub')::uuid, $2, '')`, [claimsFor(who.userId, who.email), who.email]);
  });
}

/** อู่/สิทธิ์ของผู้ใช้จากตาราง memberships (โหมดนี้ไม่มีโหมดเดิม: ไม่มีสิทธิ์ = รายการว่าง) */
export async function loadMtDirectory(who: MtIdentity): Promise<TenantDirectory> {
  await ensureMtUser(who);
  return asUser(who, null, async (query, s) => {
    const rows = await query<{ garage_id: string; branch_id: string | null; role: string; active: boolean; slug: string; name: string; status: string }>(
      `select m.garage_id::text, m.branch_id::text, m.role, m.active, g.slug, g.name, g.status
         from ${s}.memberships m join ${s}.garages g on g.garage_id = m.garage_id
        where m.user_id = ${s}.current_user_id()
        order by g.name, m.role`,
    );
    const memberships: Membership[] = [];
    const garages = new Map<string, GarageRef>();
    for (const r of rows) {
      if (!(ROLES as readonly string[]).includes(r.role)) continue;
      memberships.push({ garageId: r.garage_id, branchId: r.branch_id, role: r.role as Role, active: r.active });
      const status = r.status === "suspended" || r.status === "closed" ? r.status : "active";
      garages.set(r.garage_id, { garageId: r.garage_id, slug: r.slug, name: r.name, status });
    }
    return { memberships, garages: [...garages.values()] };
  });
}

export async function mtIsPlatformAdmin(who: MtIdentity): Promise<boolean> {
  return asUser(who, null, async (query, s) => {
    const rows = await query<{ ok: boolean }>(`select ${s}.is_platform_admin() as ok`);
    return rows[0]?.ok === true;
  });
}

/** ทั้งอู่ในรูปแบบเดิมของแอป — RLS ตัดตามสิทธิ์ผู้เรียก */
export async function mtExport(who: MtIdentity, garageId: string): Promise<Record<string, unknown>> {
  return asUser(who, garageId, async (query, s) => {
    const rows = await query<{ doc: Record<string, unknown> }>(`select ${s}.app_export_garage() as doc`);
    const doc = rows[0]?.doc;
    if (!doc || typeof doc !== "object") throw new Error("อ่านข้อมูลอู่ไม่สำเร็จ");
    return doc;
  });
}

/** บันทึกทั้งอู่ ; expectedSavedAt ไม่ตรง = MtConflictError (มีเครื่องอื่นบันทึกก่อน) */
export async function mtSave(who: MtIdentity, garageId: string, doc: unknown, expectedSavedAt?: string | null): Promise<string> {
  return asUser(who, garageId, async (query, s) => {
    const rows = await query<{ saved_at: string }>(`select ${s}.app_save_garage($1::jsonb, $2) as saved_at`, [
      JSON.stringify(doc),
      expectedSavedAt ?? null,
    ]);
    return rows[0]?.saved_at ?? new Date().toISOString();
  });
}

/** บันทึกใบงานใบเดียว (ไม่แตะใบอื่น) — สิทธิ์ตรวจใน app_save_job */
export async function mtSaveJob(who: MtIdentity, garageId: string, job: unknown): Promise<string> {
  return asUser(who, garageId, async (query, s) => {
    const rows = await query<{ saved_at: string }>(`select ${s}.app_save_job($1::jsonb) as saved_at`, [JSON.stringify(job)]);
    return rows[0]?.saved_at ?? new Date().toISOString();
  });
}

/** เขียนรายการประวัติ 1 รายการ (อีเมลผู้แก้ถูกตั้งจากบัญชีที่ล็อกอินในฐานข้อมูล) — สิทธิ์ตรวจใน app_append_history */
export async function mtAppendHistory(who: MtIdentity, garageId: string, entry: unknown): Promise<void> {
  await asUser(who, garageId, async (query, s) => {
    await query(`select ${s}.app_append_history($1::jsonb)`, [JSON.stringify(entry)]);
  });
}

/** อ่านประวัติช่วง [from, to) — ช่าง/ผู้รับเหมาได้เฉพาะใบที่ตนเห็น (ตรวจใน app_read_history) */
export async function mtReadHistory(who: MtIdentity, garageId: string, from: string, to: string): Promise<unknown[]> {
  return asUser(who, garageId, async (query, s) => {
    const rows = await query<{ h: unknown }>(`select ${s}.app_read_history($1::timestamptz, $2::timestamptz) as h`, [from, to]);
    const h = rows[0]?.h;
    return Array.isArray(h) ? h : [];
  });
}

export type MtMember = { email: string; role: Role; branchId: string | null; active: boolean };
export type MtBranch = { branchId: string; code: string; name: string; isMain: boolean; active: boolean };

export async function mtSetMember(who: MtIdentity, garageId: string, input: { email: string; role: Role; branchId: string | null; active: boolean }): Promise<void> {
  await asUser(who, garageId, async (query, s) => {
    await query(`select ${s}.app_set_member($1, $2, $3::uuid, $4)`, [input.email, input.role, input.branchId, input.active]);
  });
}

export async function mtListTeam(who: MtIdentity, garageId: string): Promise<{ members: MtMember[]; branches: MtBranch[] }> {
  return asUser(who, garageId, async (query, s) => {
    const members = await query<{ email: string; role: Role; branch_id: string | null; active: boolean }>(
      `select u.email, m.role, m.branch_id::text, m.active from ${s}.memberships m join ${s}.app_users u on u.user_id = m.user_id
        where m.garage_id = $1 order by m.role = 'owner' desc, u.email`,
      [garageId],
    );
    const branches = await query<{ branch_id: string; code: string; name: string; is_main: boolean; active: boolean }>(
      `select branch_id::text, code, name, is_main, active from ${s}.branches where garage_id = $1 order by is_main desc, code`,
      [garageId],
    );
    return {
      members: members.map((m) => ({ email: m.email, role: m.role, branchId: m.branch_id, active: m.active })),
      branches: branches.map((b) => ({ branchId: b.branch_id, code: b.code, name: b.name, isMain: b.is_main, active: b.active })),
    };
  });
}

/** เพิ่มสาขา (เจ้าของ/ผู้จัดการ/creator ตาม RLS ของ branches) */
export async function mtAddBranch(who: MtIdentity, garageId: string, input: { code: string; name: string }): Promise<void> {
  await asUser(who, garageId, async (query, s) => {
    await query(`insert into ${s}.branches (garage_id, code, name) values ($1, $2, $3)`, [garageId, input.code, input.name]);
  });
}

/** จำนวนรูปสูงสุดต่อใบงานของอู่ (รูปเอกสาร / รูปความเสียหาย) — สมาชิกทุกบทบาทอ่านได้ ; canEdit = เป็นเจ้าของอู่ */
export async function mtPhotoLimits(who: MtIdentity, garageId: string): Promise<{ doc: number; damage: number; canEdit: boolean }> {
  return asUser(who, garageId, async (query, s) => {
    const rows = await query<{ l: { doc: number; damage: number; canEdit: boolean } }>(`select ${s}.app_photo_limits() as l`);
    const l = rows[0]?.l;
    return { doc: Number(l?.doc), damage: Number(l?.damage), canEdit: l?.canEdit === true };
  });
}

/** เฉพาะเจ้าของอู่ (ตรวจใน app_set_photo_limits) */
export async function mtSetPhotoLimits(who: MtIdentity, garageId: string, doc: number, damage: number): Promise<{ doc: number; damage: number; canEdit: boolean }> {
  return asUser(who, garageId, async (query, s) => {
    const rows = await query<{ l: { doc: number; damage: number; canEdit: boolean } }>(`select ${s}.app_set_photo_limits($1, $2) as l`, [doc, damage]);
    const l = rows[0]?.l;
    return { doc: Number(l?.doc), damage: Number(l?.damage), canEdit: true };
  });
}
