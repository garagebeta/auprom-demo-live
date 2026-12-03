export const JOB_STATUSES = [
  "queued",
  "received",
  "inspecting",
  "waiting_parts",
  "repairing",
  "qc",
  "ready",
  "delivered",
  "recovered",
  "cancelled",
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_TYPES = ["cash", "insurance"] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const DAMAGE_SEVERITIES = ["A", "B", "C", "D"] as const;
export type DamageSeverity = (typeof DAMAGE_SEVERITIES)[number];

export const CLAIM_PAYMENT_STATUSES = ["priced", "claimed", "paid"] as const;
export type ClaimPaymentStatus = (typeof CLAIM_PAYMENT_STATUSES)[number];

export type Customer = {
  id: string;
  name: string;
  phone: string;
  lineId: string;
  email: string;
  address: string;
  notes: string;
  createdAt: string;
  /** เลขประจำตัวผู้เสียภาษี (ใช้ในใบแจ้งหนี้ / ใบรับรถ). */
  taxId?: string;
};

export type BlacklistEntry = {
  id: string;
  name: string;
  phone: string;
  plate: string;
  notes: string;
  createdAt: string;
};

export type Damage = {
  id: string;
  area: string;
  areaCustom: string;
  description: string;
  severity: DamageSeverity;
  photos: string[];
  supplyShop: boolean;
  supplyInsurance: boolean;
  partCost: number;
  /** งานเงินสด: รายการนี้คิดเป็นค่าแรงหรืออะไหล่บนใบแจ้งหนี้ */
  billKind?: "labor" | "part";
  claimId?: string;
};

export type InsuranceClaim = {
  id: string;
  title: string;
  claimNumber: string;
  insuranceCompany: string;
  costParts: number;
  costLabor: number;
  costOther: number;
  costOtherNote?: string;
  quotedPrice: number;
  discount: number;
  paidAmount: number;
  paymentStatus: ClaimPaymentStatus;
  paymentDueAt: string;
  paidAt: string;
  approvedAt: string;
  notes: string;
  extras: MoneyNote[];
  oldDamages: MoneyNote[];
  charges: MoneyNote[];
  damages: ClaimPart[];
  album?: string[];
  /** Damage level picked by staff for this claim (never auto-filled). */
  damageLevel?: "" | DamageSeverity;
  // ---- Insurer e-claim (EMCS) fields ----
  source?: "" | "emcs";
  eclaimNo?: string;
  notifyNo?: string;
  policyNo?: string;
  insuredName?: string;
  insurerBranch?: string;
  emcsStatus?: string;
  emcsCreatedAt?: string;
  emcsQuotedAt?: string;
  contactAt?: string;
  carInAt?: string;
  pickupAt?: string;
  repairDays?: number;
  deductible?: ClaimSidePair;
  deductibleCollected?: boolean;
  lines?: ClaimLine[];
  /** Lump-sum discount(-)/surcharge(+) per section, printed or derived (net − line sum). */
  lumps?: { garage: ClaimLumps; insurer: ClaimLumps };
  /** Totals exactly as printed by EMCS — kept only to audit the app's own calculation. */
  printedTotals?: { garage: ClaimTotals; insurer: ClaimTotals };
  comments?: ClaimComment[];
  damageNotes?: string;
  importedAt?: string;
  /** เลขใบรับรถฝั่ง EMCS ของเคลมนี้ ("เคลมที่สร้างจากใบรับรถ") — ERP 1.04 */
  emcsIntakeNo?: string;
  /** การวาง EMCS ครั้งล่าสุดของเคลมนี้ (ย้อนกลับได้รายเคลม) — ERP 1.04 */
  emcsImport?: EmcsImportRecord;
};

/** บันทึกการวาง EMCS: กรอกอะไรไป + ค่าก่อนวาง (JSON) สำหรับย้อนกลับ */
export type EmcsImportRecord = {
  importedAt: string;
  source: string;
  filled: string[];
  prev: string;
  realMs?: number;
  parseMs?: number;
  saveMs?: number;
  /** id ของแถวตารางอะไหล่ในใบงานที่การวางครั้งนี้เพิ่ม (ย้อนกลับ/วางซ้ำจะลบเฉพาะแถวเหล่านี้) */
  partLineIds?: string[];
  /** ช่องที่พนักงานกรอกเองของเคลม ณ ตอนวางเสร็จ (JSON) — ใช้ตัดสินตอนลบว่าเคลมนี้มีข้อมูลที่กรอกเองเพิ่มหรือไม่ */
  afterSig?: string;
};

/**
 * ERP 1.04: ร่องรอยการลบ/ย้อนกลับข้อมูล EMCS — กันเครื่องเวอร์ชันเก่า (หรือเครื่องที่ข้อมูลค้าง)
 * บันทึกทับแล้วเอาแถวที่ลบไปแล้วกลับมา (เซิร์ฟเวอร์ตัดออกทุกครั้งที่บันทึก)
 */
export type EmcsTombstone = {
  at: string;
  claimId: string;
  /** importedAt ของการวางที่ถูกลบ (เครื่องเก่าที่ยังส่งข้อมูลชุดนี้มา = ข้อมูลค้าง) */
  importedAt: string;
  /** ลบทั้งเคลม (เคลมนี้สร้างจากการวาง และไม่มีข้อมูลที่กรอกเอง) */
  claimRemoved: boolean;
  lineIds: string[];
  partLineIds: string[];
  /** การวางของ ERP 1.03 (job.emcsImport) */
  legacy?: boolean;
};

export type ClaimSidePair = { garage: number; insurer: number };
export type ClaimLumps = { labor: number; parts: number; other: number };
export type ClaimTotals = { sum: number; beforeVat: number; vat: number; total: number; deductible: number; net: number };
export type ClaimComment = { at: string; by: string; text: string };
export type ClaimLine = {
  id: string;
  kind: "labor" | "part" | "other";
  no: number;
  partNo: string;
  item: string;
  qty: number;
  fullPrice: number;
  quotedGrade: string;
  quoted: number;
  approvedGrade: string;
  approved: number;
  discountPct: number;
  supplier: string;
  round: string;
  status: string;
};

export type CashInstallment = {
  id: string;
  amount: number;
  dueAt: string;
  paidAt: string;
  note: string;
};

export const DOC_KINDS = [
  "registration",
  "insurance_policy",
  "price_sheet",
  "requisition",
  "parts_list",
  "damage_quote",
  "other",
] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export type JobDocument = {
  id: string;
  kind: DocKind;
  name: string;
  dataUrl: string;
  mime: string;
  createdAt: string;
};

export const QC_STATUSES = ["pending", "checking", "passed", "rework"] as const;
export type QcStatus = (typeof QC_STATUSES)[number];

export const QC_ITEM_RESULTS = ["pending", "ok", "fail"] as const;
export type QcItemResult = (typeof QC_ITEM_RESULTS)[number];

export type QcItem = {
  id: string;
  label: string;
  result: QcItemResult;
  note: string;
};

export const LABOR_DEPTS = ["knock", "putty", "paint", "polish", "contract"] as const;
export type LaborDept = (typeof LABOR_DEPTS)[number];

export type LaborLine = {
  dept: LaborDept;
  amount: number;
  days: number;
  names: string[];
};

export type MoneyNote = {
  id: string;
  label: string;
  amount: number;
  collectedAt: string;
};

export type ClaimPart = {
  id: string;
  area: string;
  severity: DamageSeverity;
};

export type PartLine = {
  id: string;
  name: string;
  approved: number;
  bought: number;
  /** งานเงินสด: ค่าแรงอยู่ซ้ายใบแจ้งหนี้ อะไหล่อยู่ขวา */
  kind?: "labor" | "part";
};

export type DriveFile = {
  fileId: string;
  name: string;
  mime: string;
  at: string;
};

export type Job = {
  id: string;
  jobNumber: string;
  plate: string;
  brand: string;
  model: string;
  year: string;
  color: string;
  mileage: string;
  customerId: string;
  jobType: JobType;
  insuranceCompany: string;
  claimNumber: string;
  status: JobStatus;
  receivedAt: string;
  appointmentAt: string;
  promisedAt: string;
  deliveredAt: string;
  advisor: string;
  mechanic: string;
  notes: string;
  damages: Damage[];
  album: string[];
  afterAlbum?: string[];
  partsAlbum?: string[];
  driveFolderId?: string;
  driveFiles?: DriveFile[];
  claims: InsuranceClaim[];
  docs: JobDocument[];
  docsNote?: string;
  qcStatus: QcStatus;
  qcBy: string;
  qcAt: string;
  qcNotes: string;
  qcItems: QcItem[];
  preQcItems: QcItem[];
  qcEnteredAt?: string;
  laborLines: LaborLine[];
  partLines?: PartLine[];
  /** งานเงินสดที่แปะเพิ่มบนใบประกัน ราคาลูกค้าอยู่ approved ต้นทุนอู่อยู่ bought */
  cashLines?: PartLine[];
  /** ERP 1.04: ร่องรอยการลบข้อมูล EMCS (ดู EmcsTombstone) — เก็บล่าสุดไม่เกิน 40 รายการ */
  emcsTombstones?: EmcsTombstone[];
  costParts: number;
  costLabor: number;
  costOther: number;
  costOtherNote?: string;
  costPartsManual?: boolean;
  costLaborManual?: boolean;
  quotedPrice: number;
  discount: number;
  paidAmount: number;
  approvedAmount: number;
  paidAt: string;
  approvedAt: string;
  installments: CashInstallment[];
  charges: MoneyNote[];
  moneyPayStatus?: "" | "due" | "paid" | "partial";
  moneyNote?: string;
  createdAt: string;
  updatedAt: string;
  createdBy?: JobActor;
  updatedBy?: JobActor;
  vin?: string;
  variant?: string;
  /** ข้อมูลเพิ่มสำหรับใบรับรถ (พิมพ์ให้ลูกค้าเซ็น). */
  intake?: Partial<JobIntakeInfo>;
  /** หัวเอกสารใบแจ้งหนี้ / ใบวางบิล ที่ออกล่าสุด (ERP 1.03; 1.04 อ่านเป็นค่าเริ่มต้นของผู้รับวางบิลเดียวกัน). */
  invoiceDoc?: JobInvoiceDoc;
  /** หัวเอกสารใบแจ้งหนี้แยกตามผู้รับวางบิล: key = "insurer:<claimId>" | "customer" | "extra:<id>" — ERP 1.04 */
  invoiceDocs?: Record<string, JobInvoiceDoc>;
  /** ใบแจ้งหนี้ที่เอาออกจากรายการเอกสาร ไม่ลบข้อมูลเคลม */
  invoiceSkip?: string[];
  /** ใบแจ้งหนี้ที่พนักงานเพิ่มเอง */
  extraInvoices?: { id: string; title: string }[];
  /** ใบเสนอราคาหลักที่ซ่อนจากรายการเอกสารและใบเคลม */
  quoteHidden?: boolean;
  /** ใบเสนอราคาที่พนักงานเพิ่มเอง */
  extraQuotes?: { id: string; title: string }[];
  /** เนื้อหาใบเสนอราคาที่เพิ่มเอง key = id ของ extraQuotes */
  quotes?: Record<string, JobQuote>;
  /** ใบเสนอราคาที่พนักงานแก้เอง (ค่าแรงซ้าย / อะไหล่ขวา) */
  quote?: JobQuote;
  /** ERP 1.03: การวาง EMCS ครั้งเดียวต่อใบงาน (ลงเคลมแรก). 1.04 เก็บที่ claim.emcsImport แทน แต่ยังอ่าน/ย้อนกลับของเดิมได้ */
  emcsImport?: EmcsImportRecord;
};

export const FUEL_LEVELS = ["E", "1/4", "1/2", "3/4", "F"] as const;

export type JobIntakeInfo = {
  plateProvince: string;
  engineNo: string;
  fuelLevel: string;
  complaint: string;
  valuables: string;
  condition: string;
  headTech: string;
  remarks: string;
  /** เลขใบรับรถฝั่ง EMCS ("เคลมที่สร้างจากใบรับรถ") ถ้ามี */
  emcsIntakeNo?: string;
  /** งานเงินสด: พิมพ์ราคาเสนอลูกค้าเบื้องต้นบนใบรับรถ (ค่าเริ่มต้น ไม่พิมพ์) */
  showEstimate?: boolean;
  /** วันที่พิมพ์บนใบรับรถ มุมขวาบน ใช้วันเดียวกันทุกจุดเซ็น */
  signDate?: string;
};

export type JobInvoiceDoc = {
  docNo: string;
  issuedAt: string;
  dueAt: string;
  /** "insurer:<claimId>" | "customer" */
  billTo: string;
  /** หมายเหตุ — พนักงานกรอกเองต่อเอกสาร ไม่มีค่าเริ่มต้น */
  note: string;
  /** การรับประกัน — พนักงานกรอกเองต่อเอกสาร ไม่มีค่าเริ่มต้น */
  warranty?: string;
  /** true = ใช้รายการค่าแรง/อะไหล่ที่แก้ในใบนี้ แทนยอดอัตโนมัติ */
  linesEdited?: boolean;
  labor?: QuoteLine[];
  parts?: QuoteLine[];
};

export type QuoteLine = {
  id: string;
  name: string;
  qty: number;
  unit: string;
  price: number;
};

/** ใบเสนอราคาที่แก้บนเอกสารได้ ทั้งรายการและช่องหัวกระดาษ */
export type JobQuote = {
  docNo: string;
  issuedAt: string;
  validUntil: string;
  customerName: string;
  phone: string;
  address: string;
  plate: string;
  vehicle: string;
  note: string;
  labor: QuoteLine[];
  parts: QuoteLine[];
};

/** ข้อมูลหัวเอกสารที่พิมพ์ (ตั้งค่าอู่ → เอกสารพิมพ์). */
export type StockMoveKind = "in" | "out" | "adjust";

export type StockItem = {
  id: string;
  name: string;
  sku: string;
  unit: string;
  qty: number;
  minQty: number;
  cost: number;
  location: string;
};

export type StockMove = {
  id: string;
  itemId: string;
  kind: StockMoveKind;
  qty: number;
  unitCost: number;
  jobId: string;
  plate: string;
  note: string;
  at: string;
};

export type ShopDocSettings = {
  taxId: string;
  branch: string;
  lineId: string;
  email: string;
  bankAccounts: string;
  intakeTerms: string;
};

export type JobActor = {
  email: string;
  staffName: string;
  role: string;
  deviceLabel: string;
};

export type ShopInfo = {
  name: string;
  phone: string;
  address: string;
  advisors: string[];
  mechanics: string[];
  contractors: string[];
  qcInspectors: string[];
  owners: string[];
  managers: string[];
  creators: string[];
  accountants: string[];
  insurers: string[];
  brands: string[];
  parts: string[];
  repairQc: string[];
  preQc: string[];
  alertLeadDays: number;
  alertLeadMinutes: number;
  browserNotify: boolean;
  dismissedAlerts: string[];
  showQcBell?: boolean;
  docs?: ShopDocSettings;
  stockItems?: StockItem[];
  stockMoves?: StockMove[];
};

export const DEFAULT_ALERT_LEAD = 1;
export const ALERT_LEAD_OPTIONS = [1, 2, 3, 7] as const;
export const DEFAULT_INSURERS = [
  "วิริยะประกันภัย",
  "กรุงเทพประกันภัย",
  "เมืองไทยประกันภัย",
  "สินมั่นคงประกันภัย",
  "ไทยวิวัฒน์ประกันภัย",
  "อาคเนย์ประกันภัย",
  "ธนชาตประกันภัย",
  "แอลเอ็มจีประกันภัย",
  "ชับบ์สามัคคีประกันภัย",
];
export const DEFAULT_BRANDS = [
  "Toyota",
  "Honda",
  "Isuzu",
  "Mazda",
  "Nissan",
  "Mitsubishi",
  "Ford",
  "MG",
  "BYD",
  "Suzuki",
  "Hyundai",
  "Kia",
  "BMW",
  "Mercedes-Benz",
  "Volvo",
  "Chevrolet",
  "Volkswagen",
  "Tesla",
  "อื่นๆ",
];

export const DEFAULT_PARTS = [
  "กันชนหน้า",
  "กันชนหลัง",
  "ไฟหน้า",
  "ไฟท้าย",
  "กระจกมองข้าง",
  "แผงประตู",
  "ฝากระโปรง",
  "สีพ่น",
  "อะไหล่ช่วงล่าง",
];

export const DEFAULT_CREATORS = ["ผู้สร้างเอ", "ผู้สร้างบี"];
export const DEFAULT_OWNERS = ["เจ้าของเดโม"];
export const DEFAULT_MANAGERS = ["ผู้จัดการเดโม"];

function withNames(current: string[] | undefined, required: string[]): string[] {
  const list = Array.isArray(current) ? current.map((name) => name.trim()).filter(Boolean) : [];
  return [...new Set([...required, ...list])];
}

function leadDaysFrom(partial: Partial<ShopInfo>): number {
  const days = Number(partial.alertLeadDays);
  if ((ALERT_LEAD_OPTIONS as readonly number[]).includes(days)) return days;
  const minutes = Number(partial.alertLeadMinutes);
  if ((ALERT_LEAD_OPTIONS as readonly number[]).includes(minutes)) return minutes;
  if (minutes === 15 || minutes === 30 || minutes === 45 || minutes === 60) return 1;
  return DEFAULT_ALERT_LEAD;
}

export function emptyShop(partial: Partial<ShopInfo> = {}): ShopInfo {
  const alertLeadDays = leadDaysFrom(partial);
  return {
    name: partial.name ?? "อู่พร้อม",
    phone: partial.phone ?? "",
    address: partial.address ?? "",
    advisors: partial.advisors ?? [],
    mechanics: partial.mechanics ?? [],
    contractors: partial.contractors ?? [],
    qcInspectors: partial.qcInspectors ?? [],
    owners: withNames(partial.owners, DEFAULT_OWNERS),
    managers: withNames(partial.managers, DEFAULT_MANAGERS),
    creators: withNames(partial.creators, DEFAULT_CREATORS),
    accountants: partial.accountants ?? [],
    insurers: Array.isArray(partial.insurers) ? partial.insurers : [...DEFAULT_INSURERS],
    brands: Array.isArray(partial.brands) ? partial.brands : [...DEFAULT_BRANDS],
    parts: Array.isArray(partial.parts) ? partial.parts : [...DEFAULT_PARTS],
    repairQc: Array.isArray(partial.repairQc) ? partial.repairQc : [],
    preQc: Array.isArray(partial.preQc) ? partial.preQc : [],
    alertLeadDays,
    alertLeadMinutes: alertLeadDays,
    browserNotify: partial.browserNotify ?? false,
    dismissedAlerts: partial.dismissedAlerts ?? [],
    showQcBell: partial.showQcBell !== false,
    docs: partial.docs,
    stockItems: Array.isArray(partial.stockItems) ? partial.stockItems : [],
    stockMoves: Array.isArray(partial.stockMoves) ? partial.stockMoves : [],
  };
}

export type GarageState = {
  shop: ShopInfo;
  customers: Customer[];
  jobs: Job[];
};
