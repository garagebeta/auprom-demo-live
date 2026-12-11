/** ตัวช่วยฝั่งหน้าจอของระบบบัญชี (ไม่ใช่ตัวบังคับสิทธิ์ — ตัวบังคับอยู่ในฐานข้อมูล) */
import { invoiceLinesFromBill, invoiceTargets } from "@/lib/print-docs";
import type { Job, QuoteLine } from "@/lib/types";
import type { DocLine } from "@/lib/acct/types";

export function errText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/^Error:\s*/, "").slice(0, 300) || "ทำรายการไม่สำเร็จ";
}

export function download(name: string, data: string | Uint8Array, mime: string) {
  const blob = new Blob([typeof data === "string" ? data : (data as BlobPart)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const fromQuote = (kind: "labor" | "part", rows: QuoteLine[] | undefined): DocLine[] =>
  (rows ?? [])
    .filter((l) => (l.name || "").trim() && (Number(l.price) || 0) !== 0)
    .map((l) => ({ kind, name: l.name.trim(), qty: Number(l.qty) || 1, unit: l.unit || "", unitPrice: Number(l.price) || 0 }));

/** ผู้รับเอกสารที่ใบงานมี (บริษัทประกันแต่ละเคลม / ลูกค้า) พร้อมรายการ ค่าแรง/ค่าอะไหล่ จากใบแจ้งหนี้เดิมของแอป */
export function jobBillTargets(job: Job): Array<{ value: string; label: string; insurer: string; lines: DocLine[] }> {
  const out: Array<{ value: string; label: string; insurer: string; lines: DocLine[] }> = [];
  for (const t of invoiceTargets(job)) {
    const { labor, parts } = invoiceLinesFromBill(t.bill);
    const insurer = t.value.startsWith("insurer:") ? t.bill.claim?.insuranceCompany || job.insuranceCompany || "" : "";
    out.push({ value: t.value, label: t.label, insurer, lines: [...fromQuote("labor", labor), ...fromQuote("part", parts)] });
  }
  const quote = [...fromQuote("labor", job.quote?.labor), ...fromQuote("part", job.quote?.parts)];
  if (quote.length) out.unshift({ value: "quote", label: "ใบเสนอราคาของใบงาน", insurer: "", lines: quote });
  return out;
}

export function monthNow(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
}

export function money(n: number | null | undefined): string {
  return (Number(n) || 0).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
