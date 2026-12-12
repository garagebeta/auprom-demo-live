/**
 * สิทธิ์ของผู้ใช้ในอู่ที่ใช้งานอยู่ ที่เซิร์ฟเวอร์ส่งมากับ loadGarage ให้หน้าจอซ่อนเมนู/ปุ่ม
 * (การบังคับจริงอยู่ฝั่งเซิร์ฟเวอร์และ RLS — ไฟล์นี้เป็นแค่ UI)
 * โหมดเดิม (ยังไม่มีไฟล์สิทธิ์) = ทำได้ทุกอย่างเหมือนก่อน
 */
export type GarageAccess = {
  /** true = อู่หลายอู่ที่มีการแยกสิทธิ์ ; false = โหมดเดิม */
  tenant: boolean;
  garageId: string | null;
  stockRead: boolean;
  stockWrite: boolean;
  /** บัญชี (เฉพาะโหมดหลายอู่): เห็นเอกสาร/เงิน — ช่าง ผู้รับเหมา ผู้ตรวจ QC ไม่เห็น */
  acctRead?: boolean;
  /** ออกเอกสาร/รับชำระ/เซ็น */
  acctIssue?: boolean;
  /** ตั้งค่าภาษีของอู่ (เจ้าของ) */
  acctOwner?: boolean;
  /** สมุดบัญชี (/accounts): เจ้าของ ผู้จัดการ บัญชี — โหมดเดิมเห็นได้ */
  booksRead?: boolean;
};

/** ต้นทุนและกำไรบนหน้าใบงาน: โหมดหลายอู่ใช้สิทธิ์สมุดบัญชี ; โหมดเดิมเห็นได้ */
export function seesJobCost(access: Pick<GarageAccess, "tenant" | "booksRead">): boolean {
  return access.tenant ? access.booksRead === true : true;
}

export const LEGACY_ACCESS: GarageAccess = { tenant: false, garageId: null, stockRead: true, stockWrite: true, booksRead: true };

const ACCESS_KEY = "ouprom-access-v1";

export function readCachedAccess(): GarageAccess {
  try {
    if (typeof window === "undefined") return LEGACY_ACCESS;
    const raw = window.localStorage.getItem(ACCESS_KEY);
    if (!raw) return LEGACY_ACCESS;
    const v = JSON.parse(raw) as Partial<GarageAccess>;
    return {
      tenant: v.tenant === true,
      garageId: typeof v.garageId === "string" ? v.garageId : null,
      // ค่าที่เสีย = ปิด (fail-closed) แต่ไม่มีค่าเลย = โหมดเดิม
      stockRead: v.stockRead === true,
      stockWrite: v.stockWrite === true,
      acctRead: v.acctRead === true,
      acctIssue: v.acctIssue === true,
      acctOwner: v.acctOwner === true,
      booksRead: v.tenant === true ? v.booksRead === true : true,
    };
  } catch {
    return LEGACY_ACCESS;
  }
}

export function writeCachedAccess(access: GarageAccess): void {
  try {
    window.localStorage.setItem(ACCESS_KEY, JSON.stringify(access));
  } catch {
    /* เต็ม/ปิดไว้ — ไม่เป็นไร */
  }
}

/** ล้างค่าที่จำไว้เมื่อสลับอู่/ออกจากระบบ (กันสต็อกและสิทธิ์ของอู่ก่อนหน้าค้างบนเครื่อง) */
export function clearCachedAccess(): void {
  try {
    window.localStorage.removeItem(ACCESS_KEY);
  } catch {
    /* ignore */
  }
}
