/**
 * ส่งออก CSV สำหรับนำเข้าโปรแกรมบัญชี
 * - generic: ทุกคอลัมน์ที่มี (1 แถว = 1 รายการในเอกสาร)
 * - FlowAccount: ตามรายชื่อคอลัมน์ "เทมเพลตที่กำหนดเอง" ที่เปิดเผยในคู่มือ FlowAccount (flowaccount.com/faq/knowledge-base/how_to_create_custom_template)
 *   ใช้ขั้น "จับคู่คอลัมน์" ของ FlowAccount ตอนนำเข้า
 * - PEAK: เรียงตามช่องของการนำเข้าใบแจ้งหนี้ในคู่มือ PEAK (peakaccount.com/peak-manual/.../import-invoice-documents)
 *   ไฟล์ฟอร์มจริงต้องดาวน์โหลดจากในโปรแกรม PEAK — ตรวจลำดับคอลัมน์กับฟอร์มนั้นก่อนนำเข้า
 */
import type { AcctDoc, AcctPayment, Purchase } from "./types.ts";
import { DOC_TYPE_LABEL, LINE_KIND_LABEL, PARTY_KIND_LABEL, PAY_METHOD_LABEL, branchLabel } from "./types.ts";

export type Table = { headers: string[]; rows: Array<Array<string | number>> };

function cell(value: string | number): string {
  const s = String(value ?? "");
  // กันสูตรใน Excel (CSV injection) และใส่เครื่องหมายคำพูดเมื่อจำเป็น
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv(t: Table): string {
  return `\uFEFF${[t.headers, ...t.rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

const dmy = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const branchCode = (p: { taxId?: string; branchKind?: string; branchNo?: string }) =>
  !p?.taxId ? "" : p.branchKind === "branch" ? (p.branchNo || "").padStart(5, "0") : "00000";

export function salesGeneric(docs: AcctDoc[]): Table {
  const headers = [
    "เลขที่เอกสาร", "ประเภทเอกสาร", "วันที่", "วันครบกำหนด", "สถานะ", "เลขใบงาน", "ทะเบียนรถ", "เลขตัวถัง", "เลขไมล์",
    "ประเภทลูกค้า", "ชื่อลูกค้า", "เลขผู้เสียภาษีลูกค้า", "สาขาลูกค้า", "ที่อยู่ลูกค้า",
    "ลำดับรายการ", "ประเภทรายการ", "รายการ", "จำนวน", "หน่วย", "ราคาต่อหน่วย", "จำนวนเงิน",
    "ราคารวม VAT", "อัตรา VAT", "ส่วนลดทั้งใบ", "รวมค่าแรง", "รวมค่าอะไหล่", "มูลค่าก่อน VAT", "VAT", "ยอดรวม",
    "เอกสารอ้างอิง", "เหตุผล (ลด/เพิ่มหนี้)", "เหตุผลยกเลิก", "sha256",
  ];
  const rows: Table["rows"] = [];
  for (const d of docs) {
    d.lines.forEach((l, i) => {
      rows.push([
        d.docNo, DOC_TYPE_LABEL[d.docType], d.issueDate, d.dueDate ?? "", d.status === "issued" ? "ออกแล้ว" : "ยกเลิก", d.jobNo,
        d.vehicle?.plate ?? "", d.vehicle?.vin ?? "", d.vehicle?.mileage ?? "",
        PARTY_KIND_LABEL[d.partyKind], d.buyer?.name ?? "", d.buyer?.taxId ?? "", d.buyer?.taxId ? branchLabel(d.buyer) : "", d.buyer?.address ?? "",
        i + 1, LINE_KIND_LABEL[l.kind], l.name, l.qty, l.unit ?? "", l.unitPrice, l.amount ?? 0,
        d.pricesIncludeVat ? "ใช่" : "ไม่ใช่", d.vatRate, d.discount, d.sumLabor, d.sumParts, d.base, d.vat, d.total,
        d.refDoc?.docNo ?? "", d.reason, d.cancelReason, d.contentHash,
      ]);
    });
  }
  return { headers, rows };
}

/** ยกส่วนลดทั้งใบไปลงบรรทัดแรกที่มูลค่าพอ (โปรแกรมบัญชีรับส่วนลดรายบรรทัด) */
function lineDiscounts(d: AcctDoc): number[] {
  const out = d.lines.map(() => 0);
  let left = d.discount;
  d.lines.forEach((l, i) => {
    if (left <= 0) return;
    const take = Math.min(left, l.amount ?? 0);
    out[i] = Math.round(take * 100) / 100;
    left = Math.round((left - take) * 100) / 100;
  });
  return out;
}

const SALE_TYPES = new Set(["invoice", "tax_invoice", "tax_invoice_abb", "receipt"]);

export function salesFlowAccount(docs: AcctDoc[]): Table {
  const headers = ["วันที่เอกสาร", "อ้างอิงจากเอกสาร", "ชื่อลูกค้า", "เลขผู้เสียภาษี", "ที่อยู่", "สาขา", "รายละเอียด", "จำนวน", "หน่วย", "ราคาต่อหน่วย", "ส่วนลด(บาท)", "พนักงานขาย", "หมายเหตุ", "โน้ตภายในบริษัท"];
  const rows: Table["rows"] = [];
  for (const d of docs) {
    if (d.status !== "issued" || !SALE_TYPES.has(d.docType)) continue;
    const disc = lineDiscounts(d);
    d.lines.forEach((l, i) => {
      rows.push([
        dmy(d.issueDate), d.docNo, d.buyer?.name || "ขายเงินสด", d.buyer?.taxId ?? "", d.buyer?.address ?? "", branchCode(d.buyer),
        `${LINE_KIND_LABEL[l.kind]}: ${l.name}`, l.qty, (l.unit ?? "").slice(0, 7), l.unitPrice, disc[i] || "", d.createdByEmail,
        [d.jobNo && `ใบงาน ${d.jobNo}`, d.vehicle?.plate && `ทะเบียน ${d.vehicle.plate}`].filter(Boolean).join(" "),
        `${DOC_TYPE_LABEL[d.docType]} · ${d.pricesIncludeVat ? "ราคารวม VAT" : "ราคาไม่รวม VAT"}`,
      ]);
    });
  }
  return { headers, rows };
}

export function salesPeak(docs: AcctDoc[]): Table {
  const headers = ["ลำดับที่", "เลขที่เอกสาร", "วันที่เอกสาร", "ลูกค้า", "เลขผู้เสียภาษี", "สาขา", "ออกใบกำกับภาษี", "ประเภทราคา", "สินค้า/บริการ", "คำอธิบาย", "จำนวน", "ราคา/หน่วย", "ส่วนลด/หน่วย", "ภาษี", "หัก ณ ที่จ่าย", "หมายเหตุ"];
  const rows: Table["rows"] = [];
  let seq = 0;
  for (const d of docs) {
    if (d.status !== "issued" || !SALE_TYPES.has(d.docType)) continue;
    seq += 1;
    const disc = lineDiscounts(d);
    const tax = d.docType === "tax_invoice" || d.docType === "tax_invoice_abb";
    d.lines.forEach((l, i) => {
      rows.push([
        seq, d.docNo, dmy(d.issueDate), d.buyer?.name || "เงินสด", d.buyer?.taxId ?? "", branchCode(d.buyer),
        tax ? "ออก" : "ไม่ออก", !d.vatRegistered ? "ไม่มี" : d.pricesIncludeVat ? "รวมภาษี" : "แยกภาษี",
        LINE_KIND_LABEL[l.kind], l.name, l.qty, l.unitPrice, disc[i] ? Math.round((disc[i] / l.qty) * 10000) / 10000 : "",
        d.vatRegistered ? `${d.vatRate}%` : "ไม่มี", "", [d.jobNo && `ใบงาน ${d.jobNo}`, d.vehicle?.plate].filter(Boolean).join(" "),
      ]);
    });
  }
  return { headers, rows };
}

export function paymentsGeneric(rows: AcctPayment[]): Table {
  return {
    headers: ["วันที่รับเงิน", "เลขที่เอกสาร", "ประเภท", "วิธีชำระ", "ยอดตัดหนี้", "รับจริง", "อัตราหัก ณ ที่จ่าย (%)", "ฐานก่อน VAT", "ภาษีหัก ณ ที่จ่าย", "เลขที่ 50 ทวิ", "อ้างอิง", "ผู้จ่าย", "ประเภทผู้จ่าย", "มัดจำ: ต้องออกใบกำกับ", "บันทึกโดย", "สถานะ", "เหตุผลยกเลิก"],
    rows: rows.map((p) => [
      p.paidOn, p.docNo ?? "", p.kind === "deposit" ? "มัดจำ" : "รับชำระ", PAY_METHOD_LABEL[p.method], p.settleAmount, p.amount, p.whtRate, p.whtBase,
      p.whtAmount, p.whtCertNo, p.reference, p.payerName, PARTY_KIND_LABEL[p.partyKind], p.kind === "deposit" ? (p.depositTaxInvoice ? "ใช่" : "ไม่") : "",
      p.recordedByEmail, p.voidedAt ? "ยกเลิก" : "ใช้งาน", p.voidReason,
    ]),
  };
}

export function purchasesGeneric(rows: Purchase[]): Table {
  return {
    headers: ["วันที่ใบกำกับ", "เลขที่ใบกำกับ", "ผู้ขาย", "เลขผู้เสียภาษีผู้ขาย", "สาขาผู้ขาย", "งวดภาษี", "รายละเอียด", "มูลค่าก่อน VAT", "VAT", "รวม", "สถานะ", "เหตุผลยกเลิก"],
    rows: rows.map((p) => [p.invoiceDate, p.invoiceNo, p.supplierName, p.supplierTaxId, p.supplierBranch, p.claimPeriod, p.description, p.base, p.vat, p.total, p.voidedAt ? "ยกเลิก" : "ใช้งาน", p.voidReason]),
  };
}
