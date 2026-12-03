/** ธงชั่วคราว (sessionStorage) ว่าใบงานนี้ควรเด้งปุ่ม "พิมพ์ใบรับรถ" — ตั้งหลังสร้างใบงาน และหลังวาง EMCS สำเร็จ */
export type IntakePromptReason = "created" | "emcs";
const KEY = (jobId: string) => `uprom:intake-prompt:${jobId}`;
const EVENT = "uprom:intake-prompt";

export function flagIntakePrompt(jobId: string, reason: IntakePromptReason) {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(KEY(jobId), reason);
  window.dispatchEvent(new Event(EVENT));
}

export function readIntakePrompt(jobId: string): IntakePromptReason | null {
  if (typeof sessionStorage === "undefined") return null;
  const v = sessionStorage.getItem(KEY(jobId));
  return v === "created" || v === "emcs" ? v : null;
}

export function clearIntakePrompt(jobId: string) {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.removeItem(KEY(jobId));
  window.dispatchEvent(new Event(EVENT));
}

export function subscribeIntakePrompt(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}
