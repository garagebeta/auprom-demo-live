import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { ROLES } from "@/lib/tenant/tenant";

type AuthContext = { userId: string; bearerToken?: string };

function ctx(context: unknown): AuthContext {
  const c = context as AuthContext;
  return { userId: c.userId, bearerToken: c.bearerToken };
}

async function admin() {
  return import("@/lib/tenant-admin.server");
}

/** หน้าเลือกอู่หลังล็อกอิน: อู่ที่เลือกได้ + อู่ที่ใช้อยู่ + เป็นผู้ดูแลแพลตฟอร์มหรือไม่ */
export const listMyGaragesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await admin()).listMyGarages(ctx(context)));

export const chooseGarageFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ garageId: z.string().uuid() }).parse(data))
  .handler(async ({ context, data }) => (await admin()).chooseGarage(ctx(context), data.garageId));

/** สร้างอู่ใหม่: เฉพาะผู้ดูแลแพลตฟอร์ม (ตรวจฝั่งเซิร์ฟเวอร์ ไม่ใช่แค่ซ่อนปุ่ม) */
export const createGarageFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z.object({ slug: z.string().min(1).max(40), name: z.string().min(1).max(120), ownerEmail: z.string().max(200).optional() }).parse(data),
  )
  .handler(async ({ context, data }) => (await admin()).createGarage(ctx(context), data));

export const addStaffFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z
      .object({
        garageId: z.string().uuid(),
        email: z.string().max(200),
        role: z.enum(ROLES),
        branchId: z.string().uuid().nullable().optional(),
        active: z.boolean().optional(),
      })
      .parse(data),
  )
  .handler(async ({ context, data }) => {
    await (await admin()).addStaff(ctx(context), data);
    return { ok: true as const };
  });

/** ทีมงานและสาขาของอู่ที่เลือก (โหมดฐานข้อมูล) */
export const listTeamFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ garageId: z.string().uuid() }).parse(data))
  .handler(async ({ context, data }) => (await admin()).listTeam(ctx(context), data.garageId));

export const addBranchFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z.object({ garageId: z.string().uuid(), code: z.string().min(1).max(12), name: z.string().min(1).max(120) }).parse(data),
  )
  .handler(async ({ context, data }) => {
    await (await admin()).addBranch(ctx(context), data);
    return { ok: true as const };
  });
