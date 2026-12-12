/** ชนิดข้อมูลบัญชี (ตรงกับ JSON ที่ฟังก์ชัน app_acct_* ในฐานข้อมูลคืนมา) — ไม่มี import ภายนอก ทดสอบด้วย node --test ได้ */
export const DOC_TYPES = ["quotation", "invoice", "tax_invoice_abb", "tax_invoice", "receipt", "credit_note", "debit_note"] as const;
export type DocType = (typeof DOC_TYPES)[number];
export type PartyKind = "person" | "company" | "insurer";
export type LineKind = "labor" | "part" | "other";
export type PayMethod = "cash" | "transfer" | "promptpay" | "card" | "cheque";
export type PayStatus = "" | "unpaid" | "partial" | "paid" | "cancelled";

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  quotation: "ใบเสนอราคา",
  invoice: "ใบแจ้งหนี้/ใบส่งของ",
  tax_invoice_abb: "ใบกำกับภาษีอย่างย่อ",
  tax_invoice: "ใบกำกับภาษี",
  receipt: "ใบเสร็จรับเงิน",
  credit_note: "ใบลดหนี้",
  debit_note: "ใบเพิ่มหนี้",
};
/** ประเภทที่เป็นเอกสารภาษี (อู่ไม่จด VAT ออกไม่ได้ — เซิร์ฟเวอร์ปฏิเสธ หน้าจอซ่อน) */
export const TAX_DOC_TYPES: readonly DocType[] = ["tax_invoice_abb", "tax_invoice", "credit_note", "debit_note"];
export const PARTY_KIND_LABEL: Record<PartyKind, string> = { person: "บุคคล", company: "นิติบุคคล", insurer: "บริษัทประกัน" };
export const LINE_KIND_LABEL: Record<LineKind, string> = { labor: "ค่าแรง", part: "ค่าอะไหล่", other: "อื่น ๆ" };
export const PAY_METHOD_LABEL: Record<PayMethod, string> = {
  cash: "เงินสด",
  transfer: "โอนเงิน",
  promptpay: "พร้อมเพย์",
  card: "บัตร",
  cheque: "เช็ค",
};
export const PAY_STATUS_LABEL: Record<PayStatus, string> = {
  "": "",
  unpaid: "รอชำระ",
  partial: "ชำระบางส่วน",
  paid: "ชำระแล้ว",
  cancelled: "ยกเลิก",
};
export const WHT_PRESETS = [3, 1] as const;

export type DocLine = { kind: LineKind; name: string; qty: number; unit?: string; unitPrice: number; amount?: number };
export type Party = {
  partyId: string;
  kind: PartyKind;
  ref: string;
  name: string;
  taxId: string;
  branchKind: "hq" | "branch";
  branchNo: string;
  address: string;
  phone: string;
  email: string;
  creditDays: number;
  requiredDocs: string[];
  active: boolean;
};
export type PartySnap = { name: string; address: string; taxId: string; branchKind: "hq" | "branch"; branchNo: string; phone: string };
export type DocFormat = { prefix: string; period: "month" | "year" | "none" };
export type AcctSettings = {
  legalName: string;
  branchKind: "hq" | "branch";
  branchNo: string;
  taxId: string;
  address: string;
  phone: string;
  vatRegistered: boolean;
  vatRate: number;
  pricesIncludeVat: boolean;
  promptpayId: string;
  whtDefaultRate: number;
  warrantyText: string;
  docFormats: Record<DocType, DocFormat> & { payment_voucher?: DocFormat; yearStyle: "ce" | "be"; width: number };
  /** ใบลดหนี้อ้างใบกำกับภาษีอย่างย่อได้ (เจ้าของตั้งต่ออู่ ; ค่าเริ่มต้น false) */
  cnAllowAbbreviated?: boolean;
  garageName: string;
  configured: boolean;
  canEdit: boolean;
  canIssue: boolean;
};
export type Balance = { total: number; debited: number; credited: number; settled: number; wht: number; outstanding: number };
export type AcctDoc = {
  docId: string;
  docType: DocType;
  docNo: string;
  issueDate: string;
  dueDate: string | null;
  status: "issued" | "cancelled";
  jobRef: string;
  jobNo: string;
  partyId: string | null;
  partyKind: PartyKind;
  buyer: PartySnap;
  seller: PartySnap;
  vehicle: { plate?: string; province?: string; brand?: string; model?: string; vin?: string; mileage?: string };
  lines: DocLine[];
  refDocId: string | null;
  refDoc: { docNo?: string; docType?: DocType; issueDate?: string; base?: number; vat?: number; total?: number };
  rootDocId: string;
  vatRegistered: boolean;
  pricesIncludeVat: boolean;
  vatRate: number;
  sumLabor: number;
  sumParts: number;
  sumOther: number;
  discount: number;
  base: number;
  vat: number;
  total: number;
  combinedReceipt: boolean;
  warranty: string;
  reason: string;
  note: string;
  contentHash: string;
  createdByEmail: string;
  createdAt: string;
  cancelledAt: string | null;
  cancelledByEmail: string;
  cancelReason: string;
  /** ใบนี้ออกแทนใบเลขที่ … (ยกเลิกแล้วออกใหม่) / ใบนี้ถูกแทนด้วยใบเลขที่ … */
  replacesDocId?: string | null;
  replacesDocNo?: string;
  replacedByDocId?: string | null;
  replacedByDocNo?: string | null;
  receivable: boolean;
  /** ใบกำกับภาษีค่ามัดจำ (ออกตอนรับเงินมัดจำ) */
  depositTaxInvoice?: boolean;
  /** ใบกำกับภาษีค่ามัดจำที่ต้องตัดออกจากใบกำกับภาษีใบสุดท้ายนี้ (กัน VAT ซ้ำ) */
  depositOffsets?: DepositOffset[];
  balance: Balance | null;
  payStatus: PayStatus;
};
export type DepositOffset = { paymentId: string; docId: string; docNo: string; issueDate: string; base: number; vat: number; total: number };

export type AcctPayment = {
  paymentId: string;
  docId: string | null;
  rootDocId: string | null;
  docNo: string | null;
  kind: "payment" | "deposit";
  method: PayMethod;
  settleAmount: number;
  amount: number;
  whtRate: number;
  whtBase: number;
  whtAmount: number;
  whtCertNo: string;
  paidOn: string;
  reference: string;
  note: string;
  jobRef: string;
  payerName: string;
  partyKind: PartyKind;
  depositTaxInvoice: boolean;
  /** ใบกำกับภาษีค่ามัดจำที่ออกแล้ว (ยังไม่ยกเลิก) */
  depositTaxDocId?: string | null;
  depositTaxDocNo?: string | null;
  recordedByEmail: string;
  createdAt: string;
  voidedAt: string | null;
  voidReason: string;
};
export type Signature = {
  signatureId: string;
  signerRole: "customer" | "staff";
  signerName: string;
  imageData: string;
  contentHash: string;
  currentHash: string | null;
  valid: boolean;
  signedAt: string;
  recordedByEmail: string;
};
export type AcctDocDetail = AcctDoc & {
  payments: AcctPayment[];
  related: Array<{ docId: string; docType: DocType; docNo: string; issueDate: string; status: string; total: number }>;
  promptpayId: string | null;
  signatures: Signature[];
};
export type Receivable = {
  docId: string;
  docNo: string;
  docType: DocType;
  issueDate: string;
  dueDate: string | null;
  partyKind: PartyKind;
  partyId: string | null;
  buyerName: string;
  jobNo: string;
  jobRef: string;
  plate: string;
  total: number;
  debited: number;
  credited: number;
  settled: number;
  outstanding: number;
  days: number;
};
export type Purchase = {
  purchaseId: string;
  supplierName: string;
  supplierTaxId: string;
  supplierBranch: string;
  invoiceNo: string;
  invoiceDate: string;
  claimPeriod: string;
  description: string;
  base: number;
  vat: number;
  total: number;
  createdByEmail: string;
  createdAt: string;
  voidedAt: string | null;
  voidReason: string;
  /** งวดที่ขอใช้ภาษีซื้อห่างจากเดือนของใบกำกับเกิน 6 เดือน (เตือน ไม่ห้าม) */
  lateClaim?: boolean;
  /** ใบสำคัญจ่ายที่ผูกกับรายการนี้ (ยังไม่ยกเลิก) */
  voucherId?: string | null;
  voucherNo?: string | null;
};

// ── ใบสำคัญจ่าย (เงินที่อู่จ่ายออก) ──
export type VoucherMethod = "cash" | "transfer" | "cheque";
export type VoucherRole = "payer" | "payee" | "approver";
export const VOUCHER_METHOD_LABEL: Record<VoucherMethod, string> = { cash: "เงินสด", transfer: "โอนเงิน", cheque: "เช็ค" };
export const VOUCHER_ROLE_LABEL: Record<VoucherRole, string> = { payer: "ผู้จ่ายเงิน", payee: "ผู้รับเงิน", approver: "ผู้อนุมัติ" };
export type VoucherLine = { name: string; amount: number };
export type Voucher = {
  voucherId: string;
  docNo: string;
  issueDate: string;
  status: "issued" | "cancelled";
  payer: PartySnap;
  payee: { name: string; address: string; taxId: string };
  lines: VoucherLine[];
  total: number;
  /** VAT ที่รวมอยู่ในยอดรวม (ถ้ามี) */
  vat: number;
  method: VoucherMethod;
  reference: string;
  whtRate: number;
  /** ฐานหัก ณ ที่จ่าย = ยอดรวม − VAT */
  whtBase: number;
  whtAmount: number;
  /** จ่ายสุทธิ = ยอดรวม − ภาษีหัก ณ ที่จ่าย */
  netPaid: number;
  note: string;
  purchaseId: string | null;
  purchaseInvoiceNo?: string | null;
  purchaseSupplier?: string | null;
  contentHash: string;
  createdByEmail: string;
  createdAt: string;
  voidedAt: string | null;
  voidedByEmail: string;
  voidReason: string;
  signedRoles: VoucherRole[];
};
export type VoucherSignature = {
  signatureId: string;
  signerRole: VoucherRole;
  signerName: string;
  imageData: string;
  contentHash: string;
  valid: boolean;
  signedAt: string;
  recordedByEmail: string;
};
export type VoucherDetail = Voucher & { signatures: VoucherSignature[] };

/** ใบกำกับภาษีเต็มรูปใบสุดท้ายที่ใช้งานอยู่ของใบงานนี้ (ไม่นับใบกำกับภาษีค่ามัดจำ/ใบที่ยกเลิก) — ใช้ซ่อนปุ่ม/ห้ามออกใบที่สอง (เซิร์ฟเวอร์ตรวจซ้ำ) */
export function activeFinalTaxInvoice(docs: AcctDoc[], jobRef: string, rootDocId?: string): AcctDoc | undefined {
  return docs.find(
    (d) =>
      d.docType === "tax_invoice" &&
      d.status === "issued" &&
      !d.depositTaxInvoice &&
      ((jobRef !== "" && d.jobRef === jobRef) || (rootDocId !== undefined && d.rootDocId === rootDocId)),
  );
}

/** ชื่อเอกสารที่พิมพ์ (ใบกำกับภาษีเต็มรูปต้องมีคำว่า "ใบกำกับภาษี") */
export function docTitle(doc: Pick<AcctDoc, "docType" | "combinedReceipt">): string {
  if (doc.docType === "tax_invoice") return doc.combinedReceipt ? "ใบกำกับภาษี/ใบเสร็จรับเงิน" : "ใบกำกับภาษี";
  if (doc.docType === "tax_invoice_abb") return doc.combinedReceipt ? "ใบกำกับภาษีอย่างย่อ/ใบเสร็จรับเงิน" : "ใบกำกับภาษีอย่างย่อ";
  return DOC_TYPE_LABEL[doc.docType];
}

export function branchLabel(p: { branchKind?: string; branchNo?: string } | null | undefined): string {
  if (!p) return "";
  return p.branchKind === "branch" ? `สาขาที่ ${(p.branchNo || "").padStart(5, "0")}` : "สำนักงานใหญ่";
}

/** เลขประจำตัวผู้เสียภาษี 13 หลัก + หลักตรวจสอบ (ตรงกับ _acct_tax_id_ok ในฐานข้อมูล) */
export function isValidTaxId(value: string): boolean {
  const v = value.replace(/[\s-]/g, "");
  if (!/^\d{13}$/.test(v)) return false;
  let s = 0;
  for (let i = 0; i < 12; i++) s += Number(v[i]) * (13 - i);
  return (11 - (s % 11)) % 10 === Number(v[12]);
}
