import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crc32 as zlibCrc32, inflateRawSync } from "node:zlib";
import { computeTotals, round2, whtFor } from "./vat.ts";
import { crc16, normalizePromptPayId, promptPayPayload } from "./promptpay.ts";
import { agingBucket, agingSummary, claimMonthGap, isLateClaim, isLateEntry, goodsReport, jobMargin, purchaseVatReport, salesVatReport } from "./reports.ts";
import { paymentsGeneric, salesFlowAccount, salesGeneric, salesPeak, toCsv } from "./export.ts";
import { buildXlsx, crc32 } from "./xlsx.ts";
import { activeFinalTaxInvoice, branchLabel, docTitle, isValidTaxId, type AcctDoc, type DocLine, type Receivable } from "./types.ts";
import { computeVoucher } from "./voucher.ts";

type VatCase = { name: string; vat: boolean; rate: number; incl: boolean; discount: number; lines: DocLine[]; expect: Record<string, number> };
const cases = JSON.parse(readFileSync(new URL("./vat-cases.json", import.meta.url), "utf8")) as VatCase[];

test("VAT math matches the shared cases (same file the SQL schema test runs)", () => {
  assert.ok(cases.length >= 8);
  for (const c of cases) {
    const t = computeTotals(c.lines, { discount: c.discount, vatRegistered: c.vat, vatRate: c.rate, pricesIncludeVat: c.incl });
    for (const k of ["sumLabor", "sumParts", "sumOther", "base", "vat", "total"] as const) assert.equal(t[k], c.expect[k], `${c.name}: ${k}`);
    assert.equal(round2(t.base + t.vat), t.total, `${c.name}: base + vat = total`);
  }
});

test("round2 is half-up and float-safe", () => {
  assert.equal(round2(1.005), 1.01);
  assert.equal(round2(0.035), 0.04);
  assert.equal(round2(105.035), 105.04);
  assert.equal(round2(-1.005), -1.01);
  assert.equal(round2(2.675), 2.68);
});

test("WHT defaults to 3% of the pre-VAT base, never of the VAT-inclusive amount", () => {
  // ใบ 1,000 + VAT 70 = 1,070 ชำระเต็ม
  assert.deepEqual(whtFor(1070, 1000, 1070), { base: 1000, wht: 30, cash: 1040 });
  // ราคาที่ป้อนแบบรวม VAT 1,070 → ถอดฐาน 1,000 ก่อน (computeTotals) แล้วค่อยคิด 3%
  const incl = computeTotals([{ kind: "labor", name: "ค่าแรง", qty: 1, unitPrice: 1070 }], { vatRegistered: true, vatRate: 7, pricesIncludeVat: true });
  assert.deepEqual([incl.base, incl.vat, incl.total], [1000, 70, 1070]);
  assert.equal(whtFor(incl.total, incl.base, incl.total).wht, 30);
  assert.notEqual(whtFor(incl.total, incl.base, incl.total).wht, round2(1070 * 0.03));
  // ชำระบางส่วน: ครึ่งหนึ่ง 535 → ฐาน 500 → 15 ; สองงวดรวม = 30 เท่ากับชำระครั้งเดียว
  const half = whtFor(535, 1000, 1070);
  assert.deepEqual(half, { base: 500, wht: 15, cash: 520 });
  assert.equal(round2(half.wht * 2), 30);
  // งวดไม่ลงตัว 400 จาก 1,605.54 (ฐาน 1,500.50)
  assert.deepEqual(whtFor(400, 1500.5, 1605.54), { base: 373.83, wht: 11.21, cash: 388.79 });
  // แก้อัตราเป็น 1% ได้ ; อู่ไม่จด VAT ฐาน = ยอดชำระ
  assert.equal(whtFor(1070, 1000, 1070, 1).wht, 10);
  assert.deepEqual(whtFor(500, 500, 500), { base: 500, wht: 15, cash: 485 });
});

test("PromptPay payload: EMVCo fields, amount, and CRC16-CCITT", () => {
  assert.equal(crc16("123456789"), "29B1"); // ค่าตรวจสอบมาตรฐานของ CRC-16/CCITT-FALSE
  assert.deepEqual(normalizePromptPayId("081-234-5678"), { tag: "01", value: "0066812345678" });
  assert.deepEqual(normalizePromptPayId("0105558096348"), { tag: "02", value: "0105558096348" });
  assert.equal(normalizePromptPayId("12345"), null);
  const p = promptPayPayload("0812345678", 1040);
  assert.ok(p.startsWith("000201010212"), "dynamic QR (มียอด) = 12");
  assert.ok(p.includes("29370016A000000677010111011300668123456785303764"));
  assert.ok(p.includes("54071040.00"));
  assert.ok(p.includes("5802TH6304"));
  assert.equal(p.slice(-4), crc16(p.slice(0, -4)));
  const s = promptPayPayload("0105558096348");
  assert.ok(s.startsWith("000201010211") && !s.includes("5404"), "ไม่ระบุยอด = static");
  assert.ok(s.includes("0213" + "0105558096348"));
  assert.throws(() => promptPayPayload("abc"));
});

test("Thai tax ID check digit and labels", () => {
  assert.equal(isValidTaxId("0105558096348"), true);
  assert.equal(isValidTaxId("0105558096349"), false);
  assert.equal(isValidTaxId("0-1055-58096-34-8"), true);
  assert.equal(branchLabel({ branchKind: "branch", branchNo: "2" }), "สาขาที่ 00002");
  assert.equal(branchLabel({ branchKind: "hq" }), "สำนักงานใหญ่");
  assert.equal(docTitle({ docType: "tax_invoice", combinedReceipt: false }), "ใบกำกับภาษี");
  assert.equal(docTitle({ docType: "tax_invoice", combinedReceipt: true }), "ใบกำกับภาษี/ใบเสร็จรับเงิน");
});

const rec = (over: Partial<Receivable>): Receivable => ({
  docId: "d", docNo: "IV1", docType: "invoice", issueDate: "2026-12-01", dueDate: null, partyKind: "person", partyId: null, buyerName: "ก",
  jobNo: "", jobRef: "", plate: "", total: 0, debited: 0, credited: 0, settled: 0, outstanding: 0, days: 0, ...over,
});

test("aging buckets 0-30 / 31-60 / 61-90 / 90+ and insurer vs customer split", () => {
  assert.deepEqual([0, 30, 31, 60, 61, 90, 91, 400].map(agingBucket), ["0-30", "0-30", "31-60", "31-60", "61-90", "61-90", "90+", "90+"]);
  const s = agingSummary([
    rec({ docNo: "A", partyKind: "insurer", partyId: "i1", buyerName: "ประกัน ก", outstanding: 1000, days: 10 }),
    rec({ docNo: "B", partyKind: "insurer", partyId: "i1", buyerName: "ประกัน ก", outstanding: 500, days: 95 }),
    rec({ docNo: "C", partyKind: "company", partyId: "c1", buyerName: "บริษัท ข", outstanding: 200.5, days: 45 }),
    rec({ docNo: "D", partyKind: "person", buyerName: "คุณ ค", outstanding: 99.5, days: 61 }),
    rec({ docNo: "E", partyKind: "person", buyerName: "คุณ ค", outstanding: 0, days: 5 }),
  ]);
  assert.equal(s.insurers.length, 1);
  assert.deepEqual(s.insurers[0].buckets, { "0-30": 1000, "31-60": 0, "61-90": 0, "90+": 500 });
  assert.equal(s.insurers[0].total, 1500);
  assert.equal(s.customers.length, 2);
  assert.deepEqual(s.totals.customers, { "0-30": 0, "31-60": 200.5, "61-90": 99.5, "90+": 0, all: 300 });
  assert.equal(s.customers.find((r) => r.name === "คุณ ค")?.docs.length, 1, "ชำระครบแล้วไม่นับ");
});

const doc = (over: Partial<AcctDoc>): AcctDoc => ({
  docId: "x", docType: "tax_invoice", docNo: "TX2612-0001", issueDate: "2026-12-05", dueDate: null, status: "issued", jobRef: "", jobNo: "", partyId: null,
  partyKind: "company", buyer: { name: "บริษัท ข", address: "ที่อยู่", taxId: "0107537000017", branchKind: "branch", branchNo: "00002", phone: "" },
  seller: { name: "อู่", address: "a", taxId: "0105558096348", branchKind: "hq", branchNo: "", phone: "" }, vehicle: { plate: "กข 1" },
  lines: [{ kind: "labor", name: "ค่าแรง", qty: 1, unitPrice: 1000, amount: 1000 }], refDocId: null, refDoc: {}, rootDocId: "x", vatRegistered: true,
  pricesIncludeVat: false, vatRate: 7, sumLabor: 1000, sumParts: 0, sumOther: 0, discount: 0, base: 1000, vat: 70, total: 1070, combinedReceipt: false,
  warranty: "", reason: "", note: "", contentHash: "a".repeat(64), createdByEmail: "adv@example.test", createdAt: "", cancelledAt: null, cancelledByEmail: "",
  cancelReason: "", receivable: true, balance: null, payStatus: "unpaid", ...over,
});

test("output VAT report: tax invoices + debit − credit notes, cancelled shown as zero, period filter", () => {
  const r = salesVatReport(
    [
      doc({}),
      doc({ docNo: "AB2612-0001", docType: "tax_invoice_abb", issueDate: "2026-12-06", buyer: { name: "", address: "", taxId: "", branchKind: "hq", branchNo: "", phone: "" }, base: 93.46, vat: 6.54, total: 100 }),
      doc({ docNo: "CN2612-0001", docType: "credit_note", issueDate: "2026-12-07", base: 250.25, vat: 17.52, total: 267.77, refDoc: { docNo: "TX2612-0001" }, receivable: false }),
      doc({ docNo: "TX2612-0002", issueDate: "2026-12-08", status: "cancelled", cancelReason: "ออกผิด" }),
      doc({ docNo: "IV2612-0001", docType: "invoice" }),
      doc({ docNo: "TX2611-0009", issueDate: "2026-11-30" }),
    ],
    "2026-12",
  );
  assert.deepEqual(r.rows.map((x) => x.docNo), ["TX2612-0001", "AB2612-0001", "CN2612-0001", "TX2612-0002"]);
  assert.equal(r.rows[1].buyer, "เงินสด");
  assert.equal(r.rows[0].branch, "สาขาที่ 00002");
  assert.equal(r.rows[2].base, -250.25);
  assert.equal(r.rows[3].vat, 0);
  assert.match(r.rows[3].note, /ยกเลิก: ออกผิด/);
  assert.deepEqual([r.base, r.vat, r.total], [843.21, 59.02, 902.23]);
});

test("input VAT report: claim period, voided excluded, late claim noted", () => {
  const p = (o: object) => ({ purchaseId: "p", supplierName: "ร้าน", supplierTaxId: "0105537000023", supplierBranch: "", invoiceNo: "1", invoiceDate: "2026-12-01", claimPeriod: "2026-12", description: "ไฟหน้า", base: 1000, vat: 70, total: 1070, createdByEmail: "", createdAt: "", voidedAt: null, voidReason: "", ...o });
  const r = purchaseVatReport([p({}), p({ invoiceNo: "2", invoiceDate: "2026-10-03", base: 100, vat: 7, total: 107 }), p({ invoiceNo: "3", voidedAt: "x" }), p({ invoiceNo: "4", claimPeriod: "2027-01" })], "2026-12");
  assert.deepEqual(r.rows.map((x) => x.invoiceNo), ["2", "1"]);
  assert.match(r.rows[0].note, /2026-10/);
  assert.deepEqual([r.base, r.vat, r.total], [1100, 77, 1177]);
});

test("goods report (section 87 style): opening rolled back from current balance, in/out at moving-average cost", () => {
  const items = [{ id: "i1", name: "ผ้าเบรก", sku: "BP-1", unit: "ชุด", qty: 8, cost: 550 }, { id: "i2", name: "ไม่เคลื่อนไหว", sku: "", unit: "ชิ้น", qty: 0, cost: 0 }];
  const moves = [
    { itemId: "i1", kind: "in" as const, qty: 10, unitCost: 500, at: "2026-11-20T03:00:00Z" },
    { itemId: "i1", kind: "in" as const, qty: 10, unitCost: 600, at: "2026-12-02T03:00:00Z" },
    { itemId: "i1", kind: "out" as const, qty: 12, unitCost: 550, at: "2026-12-10T03:00:00Z" },
    { itemId: "i1", kind: "in" as const, qty: 2, unitCost: 550, at: "2027-01-05T03:00:00Z" },
    { itemId: "i1", kind: "out" as const, qty: 2, unitCost: 550, at: "2027-01-06T03:00:00Z" },
  ];
  const r = goodsReport(items, moves, "2026-12");
  assert.equal(r.rows.length, 1);
  const row = r.rows[0];
  assert.deepEqual([row.openQty, row.inQty, row.inValue, row.outQty, row.outValue, row.closeQty, row.closeValue], [10, 10, 6000, 12, 6600, 8, 4400]);
  assert.equal(row.adjusted, false);
  assert.equal(goodsReport(items, [...moves, { itemId: "i1", kind: "adjust", qty: 8, unitCost: 550, at: "2027-01-07T00:00:00Z" }], "2026-12").rows[0].adjusted, true);
});

test("job gross margin: revenue ex-VAT from documents (CN/DN applied), cost = stock parts at average cost + job costs", () => {
  const docs = [
    doc({ jobRef: "job-1", base: 10000, vat: 700, total: 10700 }),
    doc({ jobRef: "job-1", docType: "credit_note", base: 500, receivable: false }),
    doc({ jobRef: "job-1", docType: "quotation", base: 99999, receivable: false }),
    doc({ jobRef: "job-1", status: "cancelled", base: 5000 }),
    doc({ jobRef: "job-2", base: 777 }),
  ];
  const moves = [
    { itemId: "i1", kind: "out" as const, qty: 2, unitCost: 550, at: "", jobId: "job-1" },
    { itemId: "i1", kind: "in" as const, qty: 5, unitCost: 600, at: "", jobId: "" },
    { itemId: "i1", kind: "out" as const, qty: 1, unitCost: 550, at: "", jobId: "job-2" },
  ];
  const m = jobMargin({ jobId: "job-1", docs, moves, jobCost: 3000, fallbackRevenue: 1 });
  assert.deepEqual(m, { revenue: 9500, revenueFromDocs: true, stockParts: 1100, jobCost: 3000, cost: 4100, gross: 5400, marginPct: 56.8 });
  const none = jobMargin({ jobId: "job-3", docs, moves, jobCost: 100, fallbackRevenue: 1000 });
  assert.equal(none.revenueFromDocs, false);
  assert.equal(none.gross, 900);
});

test("CSV exports: BOM, quoting, formula guard, FlowAccount/PEAK layouts", () => {
  const d = doc({ docNo: "TX2612-0001", jobNo: "OP-1", discount: 100, base: 900, vat: 63, total: 963, buyer: { name: 'บริษัท "ข", จำกัด', address: "=HYPERLINK(1)", taxId: "0107537000017", branchKind: "hq", branchNo: "", phone: "" } });
  const csv = toCsv(salesGeneric([d, doc({ docType: "quotation", docNo: "QT1" })]));
  assert.ok(csv.startsWith("\uFEFFเลขที่เอกสาร,"));
  assert.ok(csv.includes('"บริษัท ""ข"", จำกัด"'));
  assert.ok(csv.includes("'=HYPERLINK(1)"), "กันสูตร Excel");
  const fa = salesFlowAccount([d, doc({ docType: "quotation" }), doc({ status: "cancelled" }), doc({ docType: "credit_note" })]);
  assert.equal(fa.headers[0], "วันที่เอกสาร");
  assert.ok(fa.headers.includes("ส่วนลด(บาท)") && fa.headers.includes("เลขผู้เสียภาษี") && fa.headers.includes("สาขา"));
  assert.equal(fa.rows.length, 1, "เฉพาะเอกสารขายที่ยังไม่ยกเลิก");
  assert.equal(fa.rows[0][0], "05/12/2026");
  assert.equal(fa.rows[0][5], "00000");
  assert.equal(fa.rows[0][10], 100);
  const pk = salesPeak([d]);
  assert.deepEqual(pk.rows[0].slice(0, 8), [1, "TX2612-0001", "05/12/2026", 'บริษัท "ข", จำกัด', "0107537000017", "00000", "ออก", "แยกภาษี"]);
  const pay = paymentsGeneric([{ paymentId: "p", docId: "x", rootDocId: "x", docNo: "TX2612-0001", kind: "payment", method: "transfer", settleAmount: 535, amount: 520, whtRate: 3, whtBase: 500, whtAmount: 15, whtCertNo: "50T-1", paidOn: "2026-12-11", reference: "", note: "", jobRef: "", payerName: "ข", partyKind: "insurer", depositTaxInvoice: false, recordedByEmail: "", createdAt: "", voidedAt: null, voidReason: "" }]);
  assert.deepEqual(pay.rows[0].slice(0, 10), ["2026-12-11", "TX2612-0001", "รับชำระ", "โอนเงิน", 535, 520, 3, 500, 15, "50T-1"]);
});

/** อ่าน zip (store/deflate) ด้วยตัวเองเพื่อตรวจไฟล์ xlsx */
function unzip(buf: Uint8Array): Map<string, string> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = buf.length - 22;
  while (dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    assert.equal(dv.getUint32(p, true), 0x02014b50);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const size = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nlen));
    const lnl = dv.getUint16(off + 26, true);
    const lxl = dv.getUint16(off + 28, true);
    const raw = buf.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + dv.getUint32(p + 20, true));
    const data = method === 0 ? raw : new Uint8Array(inflateRawSync(raw));
    assert.equal(data.length, size);
    assert.equal(crc32(data), crc, `crc ${name}`);
    out.set(name, new TextDecoder().decode(data));
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

test("xlsx writer: valid zip, CRC matches zlib, Thai text and numbers", () => {
  const sample = new TextEncoder().encode("อู่พร้อม 123");
  assert.equal(crc32(sample), zlibCrc32(sample));
  const x = buildXlsx([
    { name: "ภาษีขาย 2026-12", rows: [["เลขที่", "มูลค่า"], ["TX2612-0001", 1500.5], ["<&>", null]] },
    { name: "ภาษีขาย 2026-12", rows: [["ซ้ำชื่อ"]] },
  ]);
  const files = unzip(x);
  assert.ok(files.has("[Content_Types].xml") && files.has("xl/workbook.xml") && files.has("xl/worksheets/sheet2.xml"));
  const s1 = files.get("xl/worksheets/sheet1.xml") ?? "";
  assert.ok(s1.includes("<v>1500.5</v>"));
  assert.ok(s1.includes("TX2612-0001") && s1.includes("&lt;&amp;&gt;"));
  const wb = files.get("xl/workbook.xml") ?? "";
  assert.equal((wb.match(/<sheet /g) ?? []).length, 2);
  assert.ok(/name="ภาษีขาย 2026-12 2"/.test(wb), "ชื่อชีตซ้ำถูกเปลี่ยน");
});

test("weighted-average cost on receipts (existing stock.ts); issues to jobs costed at the current average", async () => {
  const { applyStockMove } = await import("../stock.ts");
  type Items = Parameters<typeof applyStockMove>[0];
  let items = [{ id: "i1", name: "ผ้าเบรก", sku: "", unit: "ชุด", qty: 10, cost: 500, minQty: 0 }] as unknown as Items;
  let moves: Parameters<typeof applyStockMove>[1] = [];
  ({ items, moves } = applyStockMove(items, moves, { kind: "in", itemId: "i1", qty: 10, unitCost: 600 }));
  assert.equal(items[0].cost, 550);
  ({ items, moves } = applyStockMove(items, moves, { kind: "out", itemId: "i1", qty: 3, jobId: "job-1" }));
  assert.equal(moves[0].unitCost, 550, "ตัดเข้างานที่ต้นทุนเฉลี่ยปัจจุบัน");
  assert.equal(items[0].cost, 550);
  ({ items, moves } = applyStockMove(items, moves, { kind: "in", itemId: "i1", qty: 3, unitCost: 333.33 }));
  assert.equal(items[0].qty, 20);
  assert.equal(items[0].cost, round2((17 * 550 + 3 * 333.33) / 20));
  assert.equal(applyStockMove(items, moves, { kind: "out", itemId: "i1", qty: 21 }).error?.includes("ไม่พอ"), true);
});

test("deposit tax invoice: issued at deposit → final tax invoice reports only the remainder (no double VAT); issued later → full amount once", () => {
  // ก) ออกใบกำกับภาษีตอนรับมัดจำ 1,070 (ฐาน 1,000 VAT 70) แล้วใบสุดท้าย 1,605.54 (ฐาน 1,500.50 VAT 105.04)
  const dep = doc({ docNo: "TX2612-0010", depositTaxInvoice: true, receivable: false, base: 1000, vat: 70, total: 1070 });
  const fin = doc({ docNo: "TX2612-0011", base: 1500.5, vat: 105.04, total: 1605.54, depositOffsets: [{ paymentId: "p", docId: "d", docNo: "TX2612-0010", issueDate: "2026-12-05", base: 1000, vat: 70, total: 1070 }] });
  const a = salesVatReport([dep, fin], "2026-12");
  assert.deepEqual([a.base, a.vat], [1500.5, 105.04]);
  assert.match(a.rows.find((x) => x.docNo === "TX2612-0010")!.note, /ค่ามัดจำ/);
  assert.match(a.rows.find((x) => x.docNo === "TX2612-0011")!.note, /หักมัดจำที่ออกใบกำกับภาษี TX2612-0010/);
  // ข) ไม่ออกตอนมัดจำ → ใบสุดท้ายรายงานเต็มจำนวน
  const b = salesVatReport([doc({ docNo: "TX2612-0012", base: 1500.5, vat: 105.04, total: 1605.54, depositOffsets: [] })], "2026-12");
  assert.deepEqual([b.base, b.vat], [1500.5, 105.04]);
});

test("input VAT older than 6 months: flagged (warn), exactly 6 months not flagged", () => {
  const p = (o: object) => ({ purchaseId: "p", supplierName: "ร้าน", supplierTaxId: "", supplierBranch: "", invoiceNo: "1", invoiceDate: "2026-05-01", claimPeriod: "2026-12", description: "", base: 100, vat: 7, total: 107, createdByEmail: "", createdAt: "", voidedAt: null, voidReason: "", ...o });
  const r = purchaseVatReport([p({}), p({ invoiceNo: "2", invoiceDate: "2026-06-01" }), p({ invoiceNo: "3", invoiceDate: "2026-05-01", lateClaim: true })], "2026-12");
  assert.equal(r.lateCount, 2);
  assert.equal(r.rows.find((x) => x.invoiceNo === "2")!.late, false);
  assert.match(r.rows.find((x) => x.invoiceNo === "1")!.note, /เกิน 6 เดือน/);
  assert.equal(claimMonthGap("2025-12-31", "2026-06"), 6);
  assert.equal(claimMonthGap("2025-12-01", "2026-07"), 7);
});

test("input VAT entered more than 6 months after the invoice month is flagged even when claimed in the invoice month", () => {
  assert.equal(isLateEntry("2026-04-10", "", "2026-12"), true);
  assert.equal(isLateEntry("2026-06-01", "", "2026-12"), false);
  assert.equal(isLateEntry("2026-04-10", "2026-12", "2026-05"), true);
  assert.equal(isLateClaim({ invoiceDate: "2026-04-10", claimPeriod: "2026-04" }, "2026-12"), true);
});

test("void & reissue: voided final invoice adds nothing to the output VAT, the replacement carries the deposit offset once", () => {
  const off = [{ paymentId: "p", docId: "d", docNo: "TX2612-0010", issueDate: "2026-12-05", base: 1000, vat: 70, total: 1070 }];
  const voided = doc({ docNo: "TX2612-0011", docId: "old", status: "cancelled", cancelReason: "ยกเลิกแล้วออกใบใหม่: ชื่อผิด", replacedByDocNo: "TX2612-0012", base: 1500.5, vat: 105.04, total: 1605.54, depositOffsets: off });
  const fresh = doc({ docNo: "TX2612-0012", docId: "new", replacesDocNo: "TX2612-0011", base: 1500.5, vat: 105.04, total: 1605.54, depositOffsets: off });
  const dep = doc({ docNo: "TX2612-0010", docId: "d", depositTaxInvoice: true, base: 1000, vat: 70, total: 1070, receivable: false });
  const r = salesVatReport([dep, voided, fresh], "2026-12");
  // VAT เต็มของงานนี้ 105.04 ถูกนับครั้งเดียว: ใบมัดจำ 70 + ใบใหม่ (105.04 − 70) = 105.04 ; ใบที่ยกเลิก = 0
  assert.deepEqual([r.base, r.vat], [1500.5, 105.04]);
  const row = (no: string) => r.rows.find((x) => x.docNo === no)!;
  assert.deepEqual([row("TX2612-0011").base, row("TX2612-0011").vat], [0, 0]);
  assert.match(row("TX2612-0011").note, /ยกเลิก/);
  assert.deepEqual([row("TX2612-0012").base, row("TX2612-0012").vat], [500.5, 35.04]);
});

test("one active final tax invoice per job/root: cancelled, deposit and other-job invoices do not count", () => {
  const docs = [
    doc({ docId: "a", jobRef: "job-1", status: "cancelled" }),
    doc({ docId: "b", jobRef: "job-1", depositTaxInvoice: true }),
    doc({ docId: "c", jobRef: "job-2" }),
    doc({ docId: "d", docType: "tax_invoice_abb", jobRef: "job-1" }),
  ];
  assert.equal(activeFinalTaxInvoice(docs, "job-1"), undefined);
  assert.equal(activeFinalTaxInvoice(docs, "job-2")?.docId, "c");
  assert.equal(activeFinalTaxInvoice(docs, "")?.docId, undefined);
  const withRoot = [...docs, doc({ docId: "e", jobRef: "", rootDocId: "iv-1" })];
  assert.equal(activeFinalTaxInvoice(withRoot, "", "iv-1")?.docId, "e");
  assert.equal(activeFinalTaxInvoice(withRoot, "", "iv-2"), undefined);
});

test("payment voucher math: WHT 3% on the pre-VAT amount, net paid, no WHT when off", () => {
  assert.deepEqual(computeVoucher([3000, 2000], { withWht: true }), { total: 5000, vat: 0, whtBase: 5000, whtRate: 3, whtAmount: 150, netPaid: 4850 });
  assert.deepEqual(computeVoucher([1070], { vat: 70, withWht: true, whtRate: 3 }), { total: 1070, vat: 70, whtBase: 1000, whtRate: 3, whtAmount: 30, netPaid: 1040 });
  assert.deepEqual(computeVoucher([420.5]), { total: 420.5, vat: 0, whtBase: 0, whtRate: 0, whtAmount: 0, netPaid: 420.5 });
  assert.equal(computeVoucher([0.1, 0.2]).total, 0.3, "ผลรวมปัด 2 ตำแหน่ง ไม่มีเศษลอยตัว");
  assert.equal(computeVoucher([333.33], { withWht: true }).whtAmount, 10, "333.33 × 3% = 9.9999 → 10.00");
});
