/**
 * ล็อกเว็บสาธิตที่มีข้อมูลลูกค้าจริง: เข้าได้เฉพาะอีเมลที่อนุญาต (DEMO_ALLOWED_EMAILS) ปิดรับสมัคร (DEMO_LOCKED=1)
 * ไม่มี I/O — ทดสอบได้ด้วย node --test
 */
export type DemoLock = { locked: boolean; allowed: string[] };

export function demoLockFrom(env: Record<string, string | undefined>): DemoLock {
  const allowed = [
    ...new Set(
      (env.DEMO_ALLOWED_EMAILS ?? "")
        .split(/[,\s]+/)
        .map((e) => e.trim().toLowerCase())
        .filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)),
    ),
  ];
  // โหมดฐานข้อมูลหลายอู่ (ข้อมูลจริง) ล็อกเสมอ แม้ลืมตั้ง DEMO_LOCKED
  const locked = env.DEMO_LOCKED?.trim() === "1" || Boolean(env.MT_SCHEMA?.trim());
  return { locked, allowed };
}

/** ล็อกอยู่: ต้องอยู่ในรายชื่อเท่านั้น (รายชื่อว่าง = ไม่มีใครเข้าได้ — ปิดไว้ก่อนเสมอ) */
export function emailAllowed(lock: DemoLock, email: string | null | undefined): boolean {
  if (!lock.locked) return true;
  const e = (email ?? "").trim().toLowerCase();
  return e !== "" && lock.allowed.includes(e);
}

/** ของที่แสดงบนหน้าเข้าสู่ระบบเมื่อเว็บไม่ได้ล็อก: ปุ่ม Google/X และลิงก์สมัครให้อู่ */
export function publicLoginExtras(lock: DemoLock): { social: boolean; signup: boolean } {
  if (lock.locked) return { social: false, signup: false };
  return { social: true, signup: true };
}
