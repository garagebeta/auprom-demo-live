/** ลูกหนี้ตามอายุ / รายงานภาษีขาย / ภาษีซื้อ / สินค้าและวัตถุดิบ / กำไรขั้นต้นต่อใบงาน — ฟังก์ชันล้วน (ทดสอบได้) */
import type { AcctDoc, PartyKind, Purchase, Receivable } from "./types.ts";
import { branchLabel } from "./types.ts";
import { round2 } from "./vat.ts";

// ── ลูกหนี้ ──
export const AGING_BUCKETS = ["0-30", "31-60", "61-90", "90+"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
export const AGING_LABEL: Record<AgingBucket, string> = { "0-30": "0–30 วัน", "31-60": "31–60 วัน", "61-90": "61–90 วัน", "90+": "เกิน 90 วัน" };

export function agingBucket(days: number): AgingBucket {
  if (days <= 30) return "0-30";
  if (days <= 60) return "31-60";
  if (days <= 90) return "61-90";
  return "90+";
}

export type AgingRow = { key: string; name: string; partyKind: PartyKind; buckets: Record<AgingBucket, number>; total: number; docs: Receivable[] };
export type AgingSummary = { insurers: AgingRow[]; customers: AgingRow[]; totals: { insurers: Record<AgingBucket, number> & { all: number }; customers: Record<AgingBucket, number> & { all: number } } };

const emptyBuckets = (): Record<AgingBucket, number> => ({ "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 });

/** แยกบริษัทประกัน กับลูกค้าทั่วไป (บุคคล/นิติบุคคล) แล้วรวมตามลูกค้าและช่วงอายุหนี้ */
export function agingSummary(rows: Receivable[]): AgingSummary {
  const groups = { insurers: new Map<string, AgingRow>(), customers: new Map<string, AgingRow>() };
  const totals = { insurers: { ...emptyBuckets(), all: 0 }, customers: { ...emptyBuckets(), all: 0 } };
  for (const r of rows) {
    if (!(r.outstanding > 0)) continue;
    const side = r.partyKind === "insurer" ? "insurers" : "customers";
    const key = r.partyId || `name:${r.buyerName.trim().toLowerCase()}`;
    const g = groups[side].get(key) ?? { key, name: r.buyerName || "(ไม่ระบุชื่อ)", partyKind: r.partyKind, buckets: emptyBuckets(), total: 0, docs: [] };
    const b = agingBucket(r.days);
    g.buckets[b] = round2(g.buckets[b] + r.outstanding);
    g.total = round2(g.total + r.outstanding);
    g.docs.push(r);
    groups[side].set(key, g);
    totals[side][b] = round2(totals[side][b] + r.outstanding);
    totals[side].all = round2(totals[side].all + r.outstanding);
  }
  const sort = (m: Map<string, AgingRow>) => [...m.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "th"));
  return { insurers: sort(groups.insurers), customers: sort(groups.customers), totals };
}

// ── รายงานภาษีขาย ──
export type SalesVatRow = { no: number; date: string; docNo: string; docType: string; buyer: string; taxId: string; branch: string; base: number; vat: number; total: number; note: string };
export function salesVatReport(docs: AcctDoc[], period: string): { rows: SalesVatRow[]; base: number; vat: number; total: number } {
  const types = new Set(["tax_invoice", "tax_invoice_abb", "credit_note", "debit_note"]);
  const list = docs
    .filter((d) => types.has(d.docType) && d.issueDate.slice(0, 7) === period)
    .sort((a, b) => a.issueDate.localeCompare(b.issueDate) || a.docType.localeCompare(b.docType) || a.docNo.localeCompare(b.docNo));
  let base = 0;
  let vat = 0;
  const rows = list.map((d, i) => {
    const sign = d.docType === "credit_note" ? -1 : 1;
    const live = d.status === "issued";
    // ใบกำกับภาษีใบสุดท้าย: ตัดส่วนมัดจำที่ออกใบกำกับภาษีค่ามัดจำไปแล้วออก (กัน VAT ซ้ำ)
    const offs = live && d.docType !== "credit_note" && d.docType !== "debit_note" ? (d.depositOffsets ?? []) : [];
    const rb = live ? sign * (d.base - offs.reduce((a, o) => a + o.base, 0)) : 0;
    const rv = live ? sign * (d.vat - offs.reduce((a, o) => a + o.vat, 0)) : 0;
    base += rb;
    vat += rv;
    const note = [
      !live ? `ยกเลิก: ${d.cancelReason}` : "",
      d.docType === "credit_note" ? `ใบลดหนี้ อ้าง ${d.refDoc.docNo ?? ""}` : "",
      d.docType === "debit_note" ? `ใบเพิ่มหนี้ อ้าง ${d.refDoc.docNo ?? ""}` : "",
      d.docType === "tax_invoice_abb" ? "อย่างย่อ" : "",
      d.depositTaxInvoice ? "ใบกำกับภาษีค่ามัดจำ" : "",
      ...offs.map((o) => `หักมัดจำที่ออกใบกำกับภาษี ${o.docNo} แล้ว (ฐาน ${o.base.toFixed(2)} VAT ${o.vat.toFixed(2)})`),
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      no: i + 1,
      date: d.issueDate,
      docNo: d.docNo,
      docType: d.docType,
      buyer: d.buyer?.name || (d.docType === "tax_invoice_abb" ? "เงินสด" : ""),
      taxId: d.buyer?.taxId || "",
      branch: d.buyer?.taxId ? branchLabel(d.buyer) : "",
      base: round2(rb),
      vat: round2(rv),
      total: round2(rb + rv),
      note,
    };
  });
  return { rows, base: round2(base), vat: round2(vat), total: round2(base + vat) };
}

// ── รายงานภาษีซื้อ ──
export type PurchaseVatRow = { no: number; date: string; invoiceNo: string; supplier: string; taxId: string; branch: string; base: number; vat: number; total: number; note: string; late: boolean };
export const LATE_CLAIM_NOTE = "⚠ เกิน 6 เดือนนับจากเดือนของใบกำกับภาษี";
/** จำนวนเดือนจากเดือนของใบกำกับภาษีถึงงวดที่ขอใช้ (YYYY-MM) */
export function claimMonthGap(invoiceDate: string, claimPeriod: string): number {
  const per = claimPeriod || invoiceDate.slice(0, 7);
  return Number(per.slice(0, 4)) * 12 + Number(per.slice(5, 7)) - (Number(invoiceDate.slice(0, 4)) * 12 + Number(invoiceDate.slice(5, 7)));
}
/** เดือนปัจจุบัน YYYY-MM ตามเวลาไทย */
export function monthNowBkk(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit" }).format(now).slice(0, 7);
}
/** เกิน 6 เดือน: งวดที่ขอใช้ห่างจากเดือนใบกำกับเกิน 6 เดือน หรือ ใบกำกับเก่ากว่าเดือนปัจจุบันเกิน 6 เดือน (บันทึกช้า) */
export function isLateClaim(p: Pick<Purchase, "invoiceDate" | "claimPeriod" | "lateClaim">, today: string = monthNowBkk()): boolean {
  return (p.lateClaim ?? false) || claimMonthGap(p.invoiceDate, p.claimPeriod) > 6 || claimMonthGap(p.invoiceDate, today) > 6;
}
export function isLateEntry(invoiceDate: string, claimPeriod: string, today: string = monthNowBkk()): boolean {
  if (!invoiceDate) return false;
  return claimMonthGap(invoiceDate, claimPeriod) > 6 || claimMonthGap(invoiceDate, today) > 6;
}

export function purchaseVatReport(rows: Purchase[], period: string): { rows: PurchaseVatRow[]; base: number; vat: number; total: number; lateCount: number } {
  const list = rows.filter((p) => p.claimPeriod === period && !p.voidedAt).sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.invoiceNo.localeCompare(b.invoiceNo));
  let base = 0;
  let vat = 0;
  const out = list.map((p, i) => {
    base += p.base;
    vat += p.vat;
    return {
      no: i + 1,
      date: p.invoiceDate,
      invoiceNo: p.invoiceNo,
      supplier: p.supplierName,
      taxId: p.supplierTaxId,
      branch: p.supplierBranch || (p.supplierTaxId ? "สำนักงานใหญ่" : ""),
      base: round2(p.base),
      vat: round2(p.vat),
      total: round2(p.total),
      note: [p.invoiceDate.slice(0, 7) !== p.claimPeriod ? `ใบกำกับเดือน ${p.invoiceDate.slice(0, 7)}` : p.description, isLateClaim(p) ? LATE_CLAIM_NOTE : ""].filter(Boolean).join(" · "),
      late: isLateClaim(p),
    };
  });
  return { rows: out, base: round2(base), vat: round2(vat), total: round2(base + vat), lateCount: out.filter((r) => r.late).length };
}

// ── รายงานสินค้าและวัตถุดิบ (แนวมาตรา 87) ──
type StockItemLike = { id: string; name: string; sku: string; unit: string; qty: number; cost: number };
type StockMoveLike = { itemId: string; kind: "in" | "out" | "adjust"; qty: number; unitCost: number; at: string };
export type GoodsRow = {
  sku: string;
  name: string;
  unit: string;
  openQty: number;
  openValue: number;
  inQty: number;
  inValue: number;
  outQty: number;
  outValue: number;
  closeQty: number;
  closeValue: number;
  adjusted: boolean;
};
/**
 * ยอดยกมา/คงเหลือ ย้อนจากยอดปัจจุบันด้วยรายการรับ-จ่ายหลังสิ้นเดือน ; มูลค่ายกมา/คงเหลือคิดที่ต้นทุนถัวเฉลี่ยปัจจุบัน
 * รับเข้า/จ่ายออกใช้ต้นทุนต่อหน่วยของรายการนั้น (ถัวเฉลี่ย ณ ตอนจ่าย) ; มีการปรับยอดในหรือหลังเดือน → adjusted=true (ยอดยกมาอาจคลาด)
 */
export function goodsReport(items: StockItemLike[], moves: StockMoveLike[], period: string): { rows: GoodsRow[]; inValue: number; outValue: number; closeValue: number } {
  const rows: GoodsRow[] = [];
  let inV = 0;
  let outV = 0;
  let closeV = 0;
  for (const item of items) {
    let inAfter = 0;
    let outAfter = 0;
    let adjusted = false;
    let inQty = 0;
    let inValue = 0;
    let outQty = 0;
    let outValue = 0;
    for (const m of moves) {
      if (m.itemId !== item.id) continue;
      const mk = m.at.slice(0, 7);
      if (mk > period) {
        if (m.kind === "in") inAfter += m.qty;
        else if (m.kind === "out") outAfter += m.qty;
        else adjusted = true;
      } else if (mk === period) {
        if (m.kind === "in") {
          inQty += m.qty;
          inValue += m.qty * m.unitCost;
        } else if (m.kind === "out") {
          outQty += m.qty;
          outValue += m.qty * m.unitCost;
        } else adjusted = true;
      }
    }
    const closeQty = round2(item.qty - inAfter + outAfter);
    const openQty = round2(closeQty - inQty + outQty);
    if (openQty === 0 && inQty === 0 && outQty === 0 && closeQty === 0) continue;
    const row: GoodsRow = {
      sku: item.sku,
      name: item.name,
      unit: item.unit,
      openQty,
      openValue: round2(openQty * item.cost),
      inQty: round2(inQty),
      inValue: round2(inValue),
      outQty: round2(outQty),
      outValue: round2(outValue),
      closeQty,
      closeValue: round2(closeQty * item.cost),
      adjusted,
    };
    inV += row.inValue;
    outV += row.outValue;
    closeV += row.closeValue;
    rows.push(row);
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, "th"));
  return { rows, inValue: round2(inV), outValue: round2(outV), closeValue: round2(closeV) };
}

// ── กำไรขั้นต้นต่อใบงาน ──
/**
 * รายได้ = มูลค่าก่อน VAT ของเอกสารตั้งหนี้ของใบงาน (+ใบเพิ่มหนี้ −ใบลดหนี้ ที่ยังไม่ยกเลิก) ; ยังไม่ออกเอกสาร → ใช้รายได้จากใบงาน (fallbackRevenue)
 * ต้นทุน = อะไหล่ที่ตัดจากสต็อก (ต้นทุนถัวเฉลี่ย ณ ตอนตัด) + ต้นทุนที่บันทึกในใบงาน (ค่าแรงช่าง/อะไหล่ซื้อเข้างาน/อื่น ๆ)
 */
export function jobMargin(input: {
  jobId: string;
  docs: AcctDoc[];
  moves: Array<StockMoveLike & { jobId: string }>;
  jobCost: number;
  fallbackRevenue: number;
}): { revenue: number; revenueFromDocs: boolean; stockParts: number; jobCost: number; cost: number; gross: number; marginPct: number | null } {
  const mine = input.docs.filter((d) => d.jobRef === input.jobId && d.status === "issued");
  let revenue = 0;
  let fromDocs = false;
  for (const d of mine) {
    if (d.receivable) {
      revenue += d.base;
      fromDocs = true;
    } else if (d.docType === "debit_note") revenue += d.base;
    else if (d.docType === "credit_note") revenue -= d.base;
  }
  if (!fromDocs) revenue = input.fallbackRevenue;
  const stockParts = round2(input.moves.filter((m) => m.kind === "out" && m.jobId === input.jobId).reduce((s, m) => s + m.qty * m.unitCost, 0));
  const cost = round2(stockParts + (input.jobCost || 0));
  const gross = round2(revenue - cost);
  return {
    revenue: round2(revenue),
    revenueFromDocs: fromDocs,
    stockParts,
    jobCost: round2(input.jobCost || 0),
    cost,
    gross,
    marginPct: revenue > 0 ? Math.round((gross / revenue) * 1000) / 10 : null,
  };
}
