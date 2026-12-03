/** จำต่อใบงานว่าใบแจ้งหนี้ (ต่อผู้รับวางบิล) พิมพ์หรือแชร์แล้ว — localStorage ในเครื่อง ไม่มี network call */
const KEY = "ouprom.invoiceDone.v1";
const EVENT = "ouprom:invoice-done";
export type InvoiceDoneHow = "print" | "share" | "copy" | "line";
type Store = Record<string, { at: string; how: InvoiceDoneHow }>;

function read(): Store {
  if (typeof localStorage === "undefined") return {};
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Store) : {};
  } catch {
    return {};
  }
}

export function invoiceDone(jobId: string, billTo: string): { at: string; how: InvoiceDoneHow } | undefined {
  return read()[`${jobId}|${billTo}`];
}

export function markInvoiceDone(jobId: string, billTo: string, how: InvoiceDoneHow) {
  if (typeof localStorage === "undefined") return;
  const all = read();
  all[`${jobId}|${billTo}`] = { at: new Date().toISOString(), how };
  // เก็บแค่ 500 รายการล่าสุด
  const trimmed = Object.fromEntries(Object.entries(all).sort((a, b) => a[1].at.localeCompare(b[1].at)).slice(-500));
  localStorage.setItem(KEY, JSON.stringify(trimmed));
  window.dispatchEvent(new Event(EVENT));
}

export function subscribeInvoiceDone(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", fn);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener("storage", fn);
  };
}
