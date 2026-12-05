/**
 * โหมดฐานข้อมูล: ตัวพาข้อมูลผู้แก้ (ชื่อช่าง/เครื่อง) จาก handler ที่รู้ตัว (เช่น saveJobFn) ไปถึง writeBlob
 * เพื่อให้ "ทุกการบันทึก" เขียนประวัติจุดเดียว (writeBlob) โดยไม่เขียนซ้ำจาก handler
 */
import { AsyncLocalStorage } from "node:async_hooks";

export type HistoryActorHint = { staffName?: string; deviceLabel?: string };
export type HistoryScope = { actorHint?: HistoryActorHint };

const store = new AsyncLocalStorage<HistoryScope>();

export function runHistoryScope<T>(fn: () => Promise<T>): Promise<T> {
  return store.run({}, fn);
}

export function historyScope(): HistoryScope | undefined {
  return store.getStore();
}

/** handler เรียกเมื่อรู้ตัวผู้แก้แล้ว (ไม่มี scope = ไม่ทำอะไร) */
export function setHistoryActorHint(hint: HistoryActorHint): void {
  const scope = store.getStore();
  if (scope) scope.actorHint = hint;
}
