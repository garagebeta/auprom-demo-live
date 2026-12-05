/**
 * โหมดฐานข้อมูล: จากใบงานก่อน/หลังบันทึก → รายการประวัติที่ต้องเขียน (ใหม่ / แก้ / ลบ)
 * ฟังก์ชันล้วน (ไม่แตะฐานข้อมูล) — ตัวสร้างรายการจริงส่งเข้ามา เพื่อทดสอบได้โดยไม่ต้องมีแอปทั้งตัว
 */
import { stableJson } from "./job-save-plan.ts";

export const MAX_HISTORY_PER_SAVE = 300;

export type HistoryBuilders<J extends { id: string }, E> = {
  /** คืน null เมื่อไม่มีอะไรที่ควรบันทึก (เช่น แก้เฉพาะฟิลด์ที่ประวัติไม่ติดตาม) */
  changed: (prev: J, next: J) => E | null;
  created: (job: J) => E;
  deleted: (job: J) => E;
};

export function planHistoryEntries<J extends { id: string }, E>(
  existing: readonly J[],
  next: readonly J[],
  build: HistoryBuilders<J, E>,
  cap = MAX_HISTORY_PER_SAVE,
): { entries: E[]; skipped: number } {
  const before = new Map(existing.map((job) => [job.id, job]));
  const after = new Set(next.map((job) => job.id));
  const entries: E[] = [];
  let skipped = 0;
  const add = (entry: E | null) => {
    if (!entry) return;
    if (entries.length >= cap) skipped += 1;
    else entries.push(entry);
  };
  for (const job of next) {
    const prev = before.get(job.id);
    if (!prev) add(build.created(job));
    else if (stableJson(prev) !== stableJson(job)) add(build.changed(prev, job));
  }
  for (const job of existing) if (!after.has(job.id)) add(build.deleted(job));
  return { entries, skipped };
}

/** ช่วงเวลา [from, to) ของเดือน YYYY-MM ตามเวลาไทย */
export function monthRangeBangkok(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const year = Number(m[1]);
  const mon = Number(m[2]);
  if (mon < 1 || mon > 12) return null;
  const nextYear = mon === 12 ? year + 1 : year;
  const nextMon = mon === 12 ? 1 : mon + 1;
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return {
    from: new Date(`${pad(year, 4)}-${pad(mon)}-01T00:00:00+07:00`).toISOString(),
    to: new Date(`${pad(nextYear, 4)}-${pad(nextMon)}-01T00:00:00+07:00`).toISOString(),
  };
}
