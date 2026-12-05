import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { emptyClaim, claimPaymentStatus, EMCS_CLAIM_KEYS_V1, EMCS_CLAIM_KEYS_V2, normalizeClaimParts, normalizeMoneyNotes } from "@/lib/claims";
import { normalizeDamage, normalizeSeverity } from "@/lib/damage";
import { SEED_BLACKLIST, SEED_CUSTOMERS, SEED_JOBS, SEED_SHOP } from "@/lib/seed";
import type { Customer, Damage, InsuranceClaim, Job, JobType, ShopInfo } from "@/lib/types";
import { ALERT_LEAD_OPTIONS, DEFAULT_ALERT_LEAD, DOC_KINDS, emptyShop, LABOR_DEPTS, QC_ITEM_RESULTS, QC_STATUSES } from "@/lib/types";
import { normalizeLaborLines, withLegacyCrew } from "@/lib/labor";
import { normalizePartLines, partLinesFromLegacy } from "@/lib/parts";
import { applyEmcsTombstones } from "@/lib/emcs-tombstones";
import { emptyPreQcItems, emptyQcItems } from "@/lib/qc";
import { allocateJobNumber } from "@/lib/job-number";
import { dropForeignDocs, dropForeignMedia, foreignMedia } from "@/lib/shop-report";

const moneyField = z.coerce.number().catch(0);

function incomingPhoto(src: unknown): src is string {
  if (typeof src !== "string" || !src) return false;
  if (src.startsWith("data:image/")) return src.length >= 80 && src.length <= 1_200_000;
  return !src.startsWith("data:");
}

const damageSchema = z.object({
  id: z.string(),
  area: z.string().catch(""),
  areaCustom: z.string().catch(""),
  description: z.string().catch(""),
  severity: z.string().catch("B").transform((value) => normalizeSeverity(value)),
  photos: z.array(z.string()).catch([]),
  supplyShop: z.boolean().optional().catch(undefined),
  supplyInsurance: z.boolean().optional().catch(undefined),
  partCost: moneyField,
  billKind: z.enum(["labor", "part"]).optional().catch(undefined),
  claimId: z.string().optional().catch(""),
});

const partLineSchema = z.object({
  id: z.string().catch(""),
  name: z.string().catch(""),
  approved: moneyField,
  bought: moneyField,
  kind: z.enum(["labor", "part"]).optional().catch(undefined),
});

const docSchema = z.object({
  id: z.string(),
  kind: z.enum(DOC_KINDS).catch("price_sheet"),
  name: z.string().catch(""),
  dataUrl: z.string().catch(""),
  mime: z.string().catch(""),
  createdAt: z.string().catch(""),
});

const qcItemSchema = z.object({
  id: z.string(),
  label: z.string().catch(""),
  result: z.enum(QC_ITEM_RESULTS).catch("pending"),
  note: z.string().catch(""),
});

const claimPartSchema = z.object({
  id: z.string().catch(""),
  area: z.string().catch(""),
  severity: z.string().catch("B"),
});

const driveFileSchema = z.object({
  fileId: z.string().catch(""),
  name: z.string().catch(""),
  mime: z.string().catch(""),
  at: z.string().catch(""),
});

const moneyNoteSchema = z.object({
  id: z.string().catch(""),
  label: z.string().catch(""),
  amount: moneyField,
  collectedAt: z.string().optional().catch(""),
});

const sidePairSchema = z.object({ garage: moneyField, insurer: moneyField });
const lumpsSchema = z.object({ labor: moneyField, parts: moneyField, other: moneyField });
const totalsSchema = z.object({ sum: moneyField, beforeVat: moneyField, vat: moneyField, total: moneyField, deductible: moneyField, net: moneyField });
const claimLineSchema = z.object({
  id: z.string().catch(""),
  kind: z.enum(["labor", "part", "other"]).catch("labor"),
  no: z.coerce.number().catch(0),
  partNo: z.string().catch(""),
  item: z.string().catch(""),
  qty: z.coerce.number().catch(1),
  fullPrice: moneyField,
  quotedGrade: z.string().catch(""),
  quoted: moneyField,
  approvedGrade: z.string().catch(""),
  approved: moneyField,
  discountPct: z.coerce.number().catch(0),
  supplier: z.string().catch(""),
  round: z.string().catch(""),
  status: z.string().catch(""),
});

const emcsImportSchema = z.object({ importedAt: z.string().catch(""), source: z.string().catch(""), filled: z.array(z.string()).catch([]), prev: z.string().catch("{}"), realMs: z.number().optional().catch(undefined), parseMs: z.number().optional().catch(undefined), saveMs: z.number().optional().catch(undefined), partLineIds: z.array(z.string()).optional().catch(undefined), afterSig: z.string().optional().catch(undefined) });
const emcsTombstoneSchema = z.object({ at: z.string().catch(""), claimId: z.string().catch(""), importedAt: z.string().catch(""), claimRemoved: z.boolean().catch(false), lineIds: z.array(z.string()).catch([]), partLineIds: z.array(z.string()).catch([]), legacy: z.boolean().optional().catch(undefined) });
const quoteLineSchema = z.object({
  id: z.string().catch(""),
  name: z.string().catch(""),
  qty: z.coerce.number().catch(1),
  unit: z.string().catch(""),
  price: moneyField,
});
const quoteSchema = z.object({
  docNo: z.string().catch(""),
  issuedAt: z.string().catch(""),
  validUntil: z.string().catch(""),
  customerName: z.string().catch(""),
  phone: z.string().catch(""),
  address: z.string().catch(""),
  plate: z.string().catch(""),
  vehicle: z.string().catch(""),
  note: z.string().catch(""),
  labor: z.array(quoteLineSchema).catch([]),
  parts: z.array(quoteLineSchema).catch([]),
});
const invoiceDocSchema = z.object({
  docNo: z.string().catch(""),
  issuedAt: z.string().catch(""),
  dueAt: z.string().catch(""),
  billTo: z.string().catch(""),
  note: z.string().catch(""),
  warranty: z.string().optional().catch(""),
  linesEdited: z.boolean().optional().catch(undefined),
  labor: z.array(quoteLineSchema).optional().catch(undefined),
  parts: z.array(quoteLineSchema).optional().catch(undefined),
});

const claimSchema = z.object({
  id: z.string(),
  title: z.string().catch(""),
  claimNumber: z.string().catch(""),
  insuranceCompany: z.string().catch(""),
  costParts: moneyField,
  costLabor: moneyField,
  costOther: moneyField,
  costOtherNote: z.string().optional().catch(""),
  quotedPrice: moneyField,
  discount: moneyField,
  paidAmount: moneyField,
  paymentStatus: z.unknown().transform(claimPaymentStatus),
  paymentDueAt: z.string().catch(""),
  paidAt: z.string().catch(""),
  approvedAt: z.string().catch(""),
  notes: z.string().catch(""),
  extras: z.array(moneyNoteSchema).optional().catch(undefined),
  oldDamages: z.array(moneyNoteSchema).optional().catch(undefined),
  charges: z.array(moneyNoteSchema).optional().catch(undefined),
  damages: z.array(claimPartSchema).optional().catch(undefined),
  album: z.array(z.string()).optional().catch([]),
  damageLevel: z.enum(["", "A", "B", "C", "D"]).optional().catch(""),
  source: z.enum(["", "emcs"]).optional().catch(""),
  eclaimNo: z.string().optional().catch(""),
  notifyNo: z.string().optional().catch(""),
  policyNo: z.string().optional().catch(""),
  insuredName: z.string().optional().catch(""),
  insurerBranch: z.string().optional().catch(""),
  emcsStatus: z.string().optional().catch(""),
  emcsCreatedAt: z.string().optional().catch(""),
  emcsQuotedAt: z.string().optional().catch(""),
  contactAt: z.string().optional().catch(""),
  carInAt: z.string().optional().catch(""),
  pickupAt: z.string().optional().catch(""),
  repairDays: z.coerce.number().optional().catch(undefined),
  deductible: sidePairSchema.optional().catch(undefined),
  deductibleCollected: z.boolean().optional().catch(undefined),
  lines: z.array(claimLineSchema).optional().catch(undefined),
  lumps: z.object({ garage: lumpsSchema, insurer: lumpsSchema }).optional().catch(undefined),
  printedTotals: z.object({ garage: totalsSchema, insurer: totalsSchema }).optional().catch(undefined),
  comments: z.array(z.object({ at: z.string().catch(""), by: z.string().catch(""), text: z.string().catch("") })).optional().catch(undefined),
  damageNotes: z.string().optional().catch(""),
  importedAt: z.string().optional().catch(""),
  emcsIntakeNo: z.string().optional().catch(undefined),
  emcsImport: emcsImportSchema.optional().catch(undefined),
}).transform((claim) => ({
  ...claim,
  approvedAt: claim.approvedAt || "",
  extras: normalizeMoneyNotes(claim.extras),
  oldDamages: normalizeMoneyNotes(claim.oldDamages),
  charges: normalizeMoneyNotes(claim.charges),
  damages: normalizeClaimParts(claim.damages),
  album: (claim.album ?? []).filter(incomingPhoto),
}));

const laborLineSchema = z.object({
  dept: z.enum(LABOR_DEPTS),
  amount: moneyField,
  days: z.coerce.number().catch(0),
  names: z.array(z.string()).optional().catch(undefined),
});

const installmentSchema = z.object({
  id: z.string(),
  amount: moneyField,
  dueAt: z.string().catch(""),
  paidAt: z.string().catch(""),
  note: z.string().catch(""),
});

const customerSchema = z.object({
  id: z.string(),
  name: z.string().catch(""),
  phone: z.string().catch(""),
  lineId: z.string().catch(""),
  email: z.string().catch(""),
  address: z.string().catch(""),
  notes: z.string().catch(""),
  createdAt: z.string().catch(""),
  taxId: z.string().optional().catch(""),
});

const blacklistSchema = z.object({
  id: z.string(),
  name: z.string().catch(""),
  phone: z.string().catch(""),
  plate: z.string().catch(""),
  notes: z.string().catch(""),
  createdAt: z.string().catch(""),
});

const jobSchema = z.object({
  id: z.string(),
  jobNumber: z.string().catch(""),
  plate: z.string(),
  brand: z.string().catch(""),
  model: z.string().catch(""),
  year: z.string().catch(""),
  color: z.string().catch(""),
  mileage: z.string().catch(""),
  customerId: z.string().catch(""),
  jobType: z.enum(["cash", "insurance"]).catch("cash"),
  insuranceCompany: z.string().catch(""),
  claimNumber: z.string().catch(""),
  status: z.enum([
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
  ]).catch("received"),
  receivedAt: z.string().catch(""),
  appointmentAt: z.string().catch(""),
  promisedAt: z.string().catch(""),
  deliveredAt: z.string().catch(""),
  advisor: z.string().catch(""),
  mechanic: z.string().catch(""),
  notes: z.string().catch(""),
  damages: z.array(damageSchema).catch([]),
  album: z.array(z.string()).optional().catch(undefined),
  afterAlbum: z.array(z.string()).optional().catch([]),
  partsAlbum: z.array(z.string()).optional().catch([]),
  claims: z.array(claimSchema).catch([]),
  docs: z.array(docSchema).catch([]),
  docsNote: z.string().optional().catch(""),
  qcStatus: z.enum(QC_STATUSES).catch("pending"),
  qcBy: z.string().catch(""),
  qcAt: z.string().catch(""),
  qcNotes: z.string().catch(""),
  qcItems: z.array(qcItemSchema).optional().catch(undefined),
  preQcItems: z.array(qcItemSchema).optional().catch(undefined),
  qcEnteredAt: z.string().optional().catch(""),
  laborLines: z.array(laborLineSchema).optional().catch(undefined),
  partLines: z.array(partLineSchema).optional(),
  cashLines: z.array(partLineSchema).optional(),
  costParts: moneyField,
  costLabor: moneyField,
  costOther: moneyField,
  costOtherNote: z.string().optional().catch(""),
  costPartsManual: z.boolean().optional().catch(false),
  costLaborManual: z.boolean().optional().catch(false),
  quotedPrice: moneyField,
  discount: moneyField,
  paidAmount: moneyField,
  approvedAmount: moneyField,
  paidAt: z.string().optional().catch(""),
  approvedAt: z.string().optional().catch(""),
  installments: z.array(installmentSchema).catch([]),
  charges: z.array(moneyNoteSchema).optional().catch(undefined),
  moneyPayStatus: z.enum(["", "due", "paid", "partial"]).optional().catch(""),
  moneyNote: z.string().optional().catch(""),
  driveFolderId: z.string().optional().catch(""),
  driveFiles: z.array(driveFileSchema).optional().catch(undefined),
  vin: z.string().optional().catch(""),
  variant: z.string().optional().catch(""),
  intake: z.object({ plateProvince: z.string().catch(""), engineNo: z.string().catch(""), fuelLevel: z.string().catch(""), complaint: z.string().catch(""), valuables: z.string().catch(""), condition: z.string().catch(""), headTech: z.string().catch(""), remarks: z.string().catch(""), emcsIntakeNo: z.string().optional().catch(undefined), showEstimate: z.boolean().optional().catch(undefined), signDate: z.string().optional().catch("") }).partial().optional().catch(undefined),
  invoiceDoc: invoiceDocSchema.optional().catch(undefined),
  invoiceDocs: z.record(z.string(), invoiceDocSchema).optional().catch(undefined),
  invoiceSkip: z.array(z.string()).optional().catch(undefined),
  extraInvoices: z.array(z.object({ id: z.string(), title: z.string().catch("ใบแจ้งหนี้เพิ่ม") })).optional().catch(undefined),
  quoteHidden: z.boolean().optional().catch(undefined),
  extraQuotes: z.array(z.object({ id: z.string(), title: z.string().catch("ใบเสนอราคาเพิ่ม") })).optional().catch(undefined),
  quotes: z.record(z.string(), quoteSchema).optional().catch(undefined),
  quote: quoteSchema.optional().catch(undefined),
  emcsImport: emcsImportSchema.optional().catch(undefined),
  emcsTombstones: z.array(emcsTombstoneSchema).optional().catch(undefined),
  createdAt: z.string().catch(""),
  updatedAt: z.string().catch(""),
  createdBy: z.object({
    email: z.string().catch(""),
    staffName: z.string().catch(""),
    role: z.string().catch(""),
    deviceLabel: z.string().catch(""),
  }).optional().catch(undefined),
  updatedBy: z.object({
    email: z.string().catch(""),
    staffName: z.string().catch(""),
    role: z.string().catch(""),
    deviceLabel: z.string().catch(""),
  }).optional().catch(undefined),
}).transform((job) => ({
  ...job,
  damages: job.damages.map((d) => ({
    ...d,
    area: d.area || "อื่นๆ",
    areaCustom: d.areaCustom || "",
    supplyShop: d.supplyShop ?? job.jobType !== "insurance",
    supplyInsurance: d.supplyInsurance ?? job.jobType === "insurance",
    partCost: d.partCost || 0,
    photos: (d.photos ?? []).filter(incomingPhoto),
  })),
  album: (job.album ?? []).filter(incomingPhoto),
  afterAlbum: (job.afterAlbum ?? []).filter(incomingPhoto),
  partsAlbum: (job.partsAlbum ?? []).filter(incomingPhoto),
  driveFolderId: job.driveFolderId || "",
  driveFiles: (job.driveFiles ?? []).filter((file) => file.fileId),
  qcItems: job.qcItems ?? [],
  preQcItems: job.preQcItems ?? emptyPreQcItems(),
  laborLines: withLegacyCrew(normalizeLaborLines(job.laborLines), job.mechanic),
  partLines:
    normalizePartLines(job.partLines) ??
    partLinesFromLegacy(job.damages, job.costParts || 0, job.costPartsManual === true),
  costPartsManual: job.costPartsManual === true,
  costLaborManual: job.costLaborManual === true,
  paidAt: job.paidAt || "",
  approvedAt: job.approvedAt || "",
  charges: normalizeMoneyNotes(job.charges),
  claims: job.claims.map((claim) => ({
    ...claim,
    approvedAt: claim.approvedAt || "",
    extras: normalizeMoneyNotes(claim.extras),
    oldDamages: normalizeMoneyNotes(claim.oldDamages),
    charges: normalizeMoneyNotes(claim.charges),
    damages: normalizeClaimParts(claim.damages),
  })),
}));

const stockItemSchema = z.object({
  id: z.string(),
  name: z.string().catch(""),
  sku: z.string().catch(""),
  unit: z.string().catch("ชิ้น"),
  qty: moneyField,
  minQty: moneyField,
  cost: moneyField,
  location: z.string().catch(""),
});

const stockMoveSchema = z.object({
  id: z.string(),
  itemId: z.string().catch(""),
  kind: z.enum(["in", "out", "adjust"]).catch("adjust"),
  qty: moneyField,
  unitCost: moneyField,
  jobId: z.string().catch(""),
  plate: z.string().catch(""),
  note: z.string().catch(""),
  at: z.string().catch(""),
});

const shopSchema = z.object({
  name: z.string().catch("อู่พร้อม"),
  phone: z.string().catch(""),
  address: z.string().catch(""),
  advisors: z.array(z.string()).catch([]),
  mechanics: z.array(z.string()).catch([]),
  contractors: z.array(z.string()).optional().catch([]),
  qcInspectors: z.array(z.string()).catch([]),
  owners: z.array(z.string()).catch([]),
  managers: z.array(z.string()).catch([]),
  creators: z.array(z.string()).catch([]),
  accountants: z.array(z.string()).catch([]),
  insurers: z.array(z.string()).catch([]),
  brands: z.array(z.string()).optional().catch(undefined),
  parts: z.array(z.string()).catch([]),
  repairQc: z.array(z.string()).optional().catch(undefined),
  preQc: z.array(z.string()).optional().catch(undefined),
  alertLeadDays: z.coerce.number().catch(DEFAULT_ALERT_LEAD),
  alertLeadMinutes: z.coerce.number().catch(DEFAULT_ALERT_LEAD),
  browserNotify: z.boolean().catch(false),
  dismissedAlerts: z.array(z.string()).catch([]),
  showQcBell: z.boolean().catch(true),
  docs: z.object({ taxId: z.string().catch(""), branch: z.string().catch(""), lineId: z.string().catch(""), email: z.string().catch(""), bankAccounts: z.string().catch(""), intakeTerms: z.string().catch("") }).optional().catch(undefined),
  stockItems: z.array(stockItemSchema).optional().catch(undefined),
  stockMoves: z.array(stockMoveSchema).optional().catch(undefined),
});

type AuthContext = { userId: string; bearerToken?: string };

type ShopRow = {
  name: string;
  phone: string;
  address: string;
  advisors: unknown;
  mechanics: unknown;
  alert_prefs: unknown;
};

type CustomerRow = {
  id: string;
  name: string;
  phone: string;
  line_id: string;
  email: string;
  address: string;
  notes: string;
  created_at: unknown;
};

type JobRow = {
  id: string;
  job_number: string;
  plate: string;
  brand: string;
  model: string;
  year: string;
  color: string;
  mileage: string;
  customer_id: string;
  job_type: string;
  insurance_company: string;
  claim_number: string;
  status: string;
  received_at: unknown;
  appointment_at: string;
  promised_at: string;
  delivered_at: string;
  advisor: string;
  mechanic: string;
  notes: string;
  damages: unknown;
  claims: unknown;
  cost_parts: number;
  cost_labor: number;
  cost_other: number;
  quoted_price: number;
  discount: number;
  paid_amount: number;
  created_at: unknown;
  updated_at: unknown;
};

function iso(value: unknown): string {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function money(value: number): number {
  const n = Math.round((Number(value) || 0) * 100) / 100;
  return Number.isFinite(n) ? n : 0;
}

function parseDamages(raw: unknown): Damage[] {
  const list = (() => {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === "string" && raw) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        return [];
      }
    }
    return [];
  })();
  return list.map((item) => normalizeDamage(item));
}

function parseJsonArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string" && raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return [];
    }
  }
  return [];
}

function parseClaims(raw: unknown): InsuranceClaim[] {
  const out: InsuranceClaim[] = [];
  for (const item of parseJsonArray(raw)) {
    const parsed = claimSchema.safeParse(item);
    if (parsed.success) {
      out.push(parsed.data);
      continue;
    }
    if (item && typeof item === "object") {
      const o = item as Record<string, unknown>;
      out.push(
        emptyClaim({
          id: typeof o.id === "string" ? o.id : undefined,
          title: typeof o.title === "string" ? o.title : undefined,
          claimNumber: typeof o.claimNumber === "string" ? o.claimNumber : undefined,
          insuranceCompany: typeof o.insuranceCompany === "string" ? o.insuranceCompany : undefined,
          costParts: money(Number(o.costParts)),
          costLabor: money(Number(o.costLabor)),
          costOther: money(Number(o.costOther)),
          quotedPrice: money(Number(o.quotedPrice)),
          discount: money(Number(o.discount)),
          paidAmount: money(Number(o.paidAmount)),
          paymentStatus: claimPaymentStatus(o.paymentStatus),
          paymentDueAt: typeof o.paymentDueAt === "string" ? o.paymentDueAt : "",
          paidAt: typeof o.paidAt === "string" ? o.paidAt : "",
          notes: typeof o.notes === "string" ? o.notes : "",
        }),
      );
    }
  }
  return out;
}

function parseNames(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === "string" && raw) {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const name = item.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

function parseAlertPrefs(raw: unknown): Pick<ShopInfo, "alertLeadDays" | "alertLeadMinutes" | "browserNotify" | "dismissedAlerts"> {
  let obj: Record<string, unknown> = {};
  if (typeof raw === "string" && raw) {
    try {
      obj = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      obj = {};
    }
  } else if (raw && typeof raw === "object") {
    obj = raw as Record<string, unknown>;
  }
  const daysRaw = Number(obj.alertLeadDays ?? obj.alertLeadMinutes);
  const lead = (ALERT_LEAD_OPTIONS as readonly number[]).includes(daysRaw)
    ? daysRaw
    : daysRaw === 15 || daysRaw === 30 || daysRaw === 45 || daysRaw === 60
      ? 1
      : DEFAULT_ALERT_LEAD;
  const dismissed = Array.isArray(obj.dismissedAlerts)
    ? obj.dismissedAlerts.filter((x): x is string => typeof x === "string").slice(-150)
    : [];
  return {
    alertLeadDays: lead,
    alertLeadMinutes: lead,
    browserNotify: obj.browserNotify === true,
    dismissedAlerts: dismissed,
  };
}

function mapShop(row: ShopRow): ShopInfo {
  return emptyShop({
    name: row.name,
    phone: row.phone,
    address: row.address,
    advisors: parseNames(row.advisors),
    mechanics: parseNames(row.mechanics),
    ...parseAlertPrefs(row.alert_prefs),
  });
}

function mapCustomer(row: CustomerRow): Customer {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    lineId: row.line_id,
    email: row.email,
    address: row.address,
    notes: row.notes,
    createdAt: iso(row.created_at),
  };
}

function legacyClaim(row: JobRow): InsuranceClaim {
  return emptyClaim({
    id: `legacy-${row.id}`,
    title: "เคลมรถประกัน",
    claimNumber: row.claim_number ?? "",
    insuranceCompany: row.insurance_company ?? "",
    costParts: money(row.cost_parts),
    costLabor: money(row.cost_labor),
    costOther: money(row.cost_other),
    quotedPrice: money(row.quoted_price),
    discount: money(row.discount),
    paidAmount: money(row.paid_amount),
    paymentStatus:
      money(row.paid_amount) > 0 && money(row.paid_amount) >= money(row.quoted_price) - money(row.discount)
        ? "paid"
        : "priced",
    paidAt: money(row.paid_amount) > 0 ? iso(row.updated_at).slice(0, 10) : "",
  });
}

function mapJob(row: JobRow): Job {
  let claims = parseClaims(row.claims);
  if (
    claims.length === 0 &&
    row.job_type === "insurance" &&
    (row.claim_number || money(row.quoted_price) || money(row.cost_parts) || money(row.cost_labor))
  ) {
    claims = [legacyClaim(row)];
  }
  return {
    id: row.id,
    jobNumber: row.job_number,
    plate: row.plate,
    brand: row.brand,
    model: row.model,
    year: row.year,
    color: row.color,
    mileage: row.mileage,
    customerId: row.customer_id,
    jobType: (row.job_type === "insurance" ? "insurance" : "cash") as JobType,
    insuranceCompany: row.insurance_company,
    claimNumber: row.claim_number,
    status: row.status as Job["status"],
    receivedAt: iso(row.received_at),
    appointmentAt: row.appointment_at ?? "",
    promisedAt: row.promised_at ?? "",
    deliveredAt: row.delivered_at ?? "",
    advisor: row.advisor,
    mechanic: row.mechanic,
    notes: row.notes,
    damages: parseDamages(row.damages),
    album: [],
    claims,
    docs: [],
    qcStatus: "pending",
    qcBy: "",
    qcAt: "",
    qcNotes: "",
    qcItems: emptyQcItems(),
    preQcItems: emptyPreQcItems(),
    laborLines: normalizeLaborLines(undefined),
    costParts: money(row.cost_parts),
    costLabor: money(row.cost_labor),
    costOther: money(row.cost_other),
    costPartsManual: false,
    costLaborManual: false,
    quotedPrice: money(row.quoted_price),
    discount: money(row.discount),
    paidAmount: money(row.paid_amount),
    approvedAmount: 0,
    paidAt: "",
    approvedAt: "",
    installments: [],
    charges: [],
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

async function loadFromLocalSql(
  userId: string,
): Promise<{ shop: ShopInfo; customers: Customer[]; jobs: Job[] } | null> {
  try {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const shops = await sql<ShopRow>`
      select name, phone, address, advisors, mechanics, alert_prefs from shops where user_id = ${userId}
    `;
    const customerRows = await sql<CustomerRow>`
      select id, name, phone, line_id, email, address, notes, created_at
      from customers where user_id = ${userId} order by created_at desc
    `;
    const jobRows = await sql<JobRow>`
      select id, job_number, plate, brand, model, year, color, mileage,
        customer_id, job_type, insurance_company, claim_number, status,
        received_at, appointment_at, promised_at, delivered_at, advisor, mechanic, notes,
        damages, claims, cost_parts, cost_labor, cost_other, quoted_price, discount,
        paid_amount, created_at, updated_at
      from jobs where user_id = ${userId} order by received_at desc
    `;
    if (shops.length === 0 && customerRows.length === 0 && jobRows.length === 0) return null;
    return {
      shop: shops[0] ? mapShop(shops[0]) : emptyShop({ name: SEED_SHOP.name }),
      customers: customerRows.map(mapCustomer),
      jobs: jobRows.map(mapJob),
    };
  } catch {
    return null;
  }
}

async function cloud() {
  return import("@/lib/garage-cloud.server");
}

function ctx(context: unknown): AuthContext {
  const c = context as AuthContext;
  return { userId: c.userId, bearerToken: c.bearerToken };
}

export const loadMediaFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ ids: z.array(z.string().min(1).max(80)).max(40) }).parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, readMedia } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    const out: Record<string, string> = {};
    for (const id of data.ids) {
      const raw = await readMedia(owner, id);
      if (raw) out[id] = raw;
    }
    return out;
  });

export const saveMediaFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ dataUrl: z.string().min(80).max(1_600_000) }).parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, writeMedia } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    const ref = await writeMedia(owner, data.dataUrl);
    return { ref };
  });

export const peekGarageFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { ownerFromAuth, readGarageRev } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    const savedAt = await readGarageRev(owner);
    return { savedAt };
  });

export const loadGarage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const ownerCtx = ctx(context);
    const { ownerFromAuth, loadGarageBlob, saveGarageBlob, emptyGarageBlob, ensureGarageRev, accessOf } = await cloud();
    const owner = await ownerFromAuth(ownerCtx);
    try {
    let blob = await loadGarageBlob(owner);
    if (!blob) {
      const local = await loadFromLocalSql(ownerCtx.userId);
      if (local && (local.jobs.length > 0 || local.customers.length > 0 || local.shop.phone || local.shop.address)) {
        blob = {
          v: 1,
          ownerKey: owner.ownerKey,
          shop: local.shop,
          customers: local.customers,
          jobs: local.jobs,
          blacklist: [],
          savedAt: new Date().toISOString(),
        };
        await saveGarageBlob(owner, blob);
      }
    }
    if (!blob) {
      blob = emptyGarageBlob(owner.ownerKey);
      await saveGarageBlob(owner, blob);
    }
    await ensureGarageRev(owner, blob.savedAt || "");
    return {
      shop: emptyShop(blob.shop),
      customers: blob.customers.filter((c) => Boolean(c?.id)),
      jobs: blob.jobs.flatMap((job) => {
        const parsed = jobSchema.safeParse(job);
        return parsed.success ? [parsed.data] : [];
      }),
      blacklist: (blob.blacklist ?? []).flatMap((row) => {
        const parsed = blacklistSchema.safeParse(row);
        return parsed.success ? [parsed.data] : [];
      }),
      savedAt: blob.savedAt || "",
      access: accessOf(owner),
    };
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (/402|egress|quota|restricted/i.test(message)) {
        throw new Error("ที่เก็บคลาวด์เต็มโควต้าการรับส่งข้อมูล");
      }
      throw err;
    }
  });

export const saveShopFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => shopSchema.parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, patchGarageBlob } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    // เครื่องเวอร์ชันเก่าไม่รู้จัก shop.docs (หัวเอกสารพิมพ์) จึงไม่ได้ส่งมา: คงค่าเดิมไว้
    await patchGarageBlob(owner, (g) => ({
      ...g,
      shop: emptyShop({
        ...data,
        docs: data.docs ?? g.shop.docs,
        stockItems: data.stockItems ?? g.shop.stockItems,
        stockMoves: data.stockMoves ?? g.shop.stockMoves,
      }),
    }));
    return data;
  });

export const saveCustomerFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => customerSchema.parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, patchGarageBlob } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    await patchGarageBlob(owner, (g) => {
      const i = g.customers.findIndex((c) => c.id === data.id);
      // เครื่องเวอร์ชันเก่าไม่รู้จักเลขผู้เสียภาษีลูกค้า (taxId): คงค่าเดิมไว้
      const keep = (c: Customer) => (data.taxId === undefined && c.taxId !== undefined ? { ...data, taxId: c.taxId } : data);
      const customers = i >= 0 ? g.customers.map((c) => (c.id === data.id ? keep(c) : c)) : [data, ...g.customers];
      return { ...g, customers };
    });
    return data;
  });

function keepDocRef(next: string, prev: string | undefined): string {
  const old = prev || "";
  if (next.startsWith("data:image/")) {
    if (next.length < 80 || next.length > 1_200_000) {
      return old.startsWith("media:") || old.startsWith("drive:") || old.startsWith("local:") ? old : "";
    }
    return next;
  }
  if ((next.startsWith("local:") || !next) && (old.startsWith("media:") || old.startsWith("drive:"))) return old;
  if (next.startsWith("local:") && old.startsWith("local:") && old !== next) return old;
  return next;
}

function keepPhotoRefs(next: string[] | undefined, prev: string[] | undefined): string[] {
  const previous = prev ?? [];
  const incoming = next ?? [];
  const out: string[] = [];
  for (const src of incoming) {
    if (!src || src.startsWith("data:") && !src.startsWith("data:image/")) continue;
    if (src.startsWith("data:image/")) {
      if (src.length < 80 || src.length > 1_200_000 || out.includes(src)) continue;
      out.push(src);
      continue;
    }
    const stored = src.startsWith("media:") || src.startsWith("drive:") || previous.includes(src);
    if (!stored || out.includes(src)) continue;
    out.push(src);
  }
  if (incoming.some((src) => src.startsWith("local:"))) {
    for (const src of previous) {
      if ((src.startsWith("media:") || src.startsWith("drive:")) && !out.includes(src)) out.push(src);
    }
  }
  return out.slice(0, 2000);
}

const actorHintSchema = z.object({
  staffName: z.string().max(80).catch(""),
  deviceLabel: z.string().max(80).catch(""),
  deviceId: z.string().max(80).optional().catch(""),
});

async function bindCreator<T extends { staffName: string; deviceId?: string }>(
  owner: { ownerKey: string; userId: string; email: string | null },
  creators: string[] | undefined,
  actor: T,
): Promise<T> {
  const claimed = actor.staffName.trim();
  if (!claimed || !(creators ?? []).some((item) => item.trim() === claimed)) return actor;
  const { trustedStaffName } = await import("@/lib/dev.server");
  const staffName = await trustedStaffName(owner, actor.deviceId || "", claimed, creators ?? []);
  return { ...actor, staffName };
}

function unionStored(list: string[] | undefined, prev: string[] | undefined, stale: boolean): string[] {
  const out = [...(list ?? [])];
  if (!stale) return out.slice(0, 2000);
  for (const src of prev ?? []) {
    if ((src.startsWith("media:") || src.startsWith("drive:")) && !out.includes(src)) out.push(src);
  }
  return out.slice(0, 2000);
}

function mergePhotoRows<T extends { id: string }>(
  next: T[],
  prev: T[] | undefined,
  stale: boolean,
  read: (row: T) => string[] | undefined,
  write: (row: T, photos: string[]) => T,
): T[] {
  if (!stale) return next;
  const prevById = new Map((prev ?? []).map((row) => [row.id, row]));
  const seen = new Set<string>();
  const out = next.map((row) => {
    seen.add(row.id);
    const old = prevById.get(row.id);
    return old ? write(row, unionStored(read(row), read(old), true)) : row;
  });
  for (const old of prev ?? []) {
    if (!seen.has(old.id)) out.push(old);
  }
  return out;
}

function mergeDocs<T extends { id: string; dataUrl?: string }>(next: T[], prev: T[] | undefined, stale: boolean): T[] {
  if (!stale) return next;
  const prevById = new Map((prev ?? []).map((row) => [row.id, row]));
  const seen = new Set<string>();
  const out = next.map((row) => {
    seen.add(row.id);
    const oldUrl = prevById.get(row.id)?.dataUrl || "";
    const url = row.dataUrl || "";
    if ((oldUrl.startsWith("media:") || oldUrl.startsWith("drive:")) && !url.startsWith("media:") && !url.startsWith("drive:")) {
      return { ...row, dataUrl: oldUrl };
    }
    return row;
  });
  for (const old of prev ?? []) {
    if (!seen.has(old.id)) out.push(old);
  }
  return out;
}

/**
 * เครื่องที่รันเวอร์ชัน ERP 1.03 ขึ้นไปส่ง docsSchema = 1 มากับการบันทึกใบงาน
 * เครื่องที่ยังเปิดหน้าเวอร์ชันเก่าค้างไว้ไม่รู้จักช่องใหม่ จึงไม่ได้ส่งมา
 * เซิร์ฟเวอร์ต้องคงค่าเดิมของช่องเหล่านั้นไว้ ไม่ให้หายตอนเครื่องเก่ากดบันทึก
 */
export const DOCS_SCHEMA = 2;
/** ช่องระดับใบงานที่เพิ่มในแต่ละรุ่น: 1 = ERP 1.03, 2 = ERP 1.04 (หลายเคลมต่อคัน) */
const DOCS_JOB_KEYS_BY_SCHEMA: Record<number, readonly string[]> = {
  1: ["vin", "variant", "intake", "invoiceDoc", "emcsImport"],
  2: ["invoiceDocs", "emcsTombstones"],
};
const DOCS_CLAIM_KEYS_BY_SCHEMA: Record<number, readonly string[]> = { 1: EMCS_CLAIM_KEYS_V1, 2: EMCS_CLAIM_KEYS_V2 };
/** ช่องที่เครื่องรุ่น clientSchema ไม่รู้จัก (ต้องคงค่าเดิมไว้ให้) */
export function unknownDocKeys(clientSchema: number): { job: string[]; claim: string[] } {
  const job: string[] = [];
  const claim: string[] = [];
  for (let v = clientSchema + 1; v <= DOCS_SCHEMA; v++) {
    job.push(...(DOCS_JOB_KEYS_BY_SCHEMA[v] ?? []));
    claim.push(...(DOCS_CLAIM_KEYS_BY_SCHEMA[v] ?? []));
  }
  return { job, claim };
}

function parseSave(data: unknown): { job: z.infer<typeof jobSchema>; actor: { staffName: string; deviceLabel: string; deviceId?: string }; seenSavedAt: string; legacyClient: boolean; clientSchema: number } {
  const bag = typeof data === "object" && data ? (data as Record<string, unknown>) : {};
  const actor = actorHintSchema.catch({ staffName: "", deviceLabel: "", deviceId: "" }).parse(bag.actor ?? {});
  const seenSavedAt = typeof bag.seenSavedAt === "string" ? bag.seenSavedAt.slice(0, 40) : "";
  // 0 = ERP 1.02 (ไม่ส่ง docsSchema), 1 = ERP 1.03, 2 = ERP 1.04
  const clientSchema = typeof bag.docsSchema === "number" && Number.isInteger(bag.docsSchema) && bag.docsSchema >= 0 ? Math.min(bag.docsSchema, DOCS_SCHEMA) : 0;
  const legacyClient = clientSchema < DOCS_SCHEMA;
  const rest = { ...bag };
  delete rest.actor;
  delete rest.seenSavedAt;
  delete rest.docsSchema;
  return { job: jobSchema.parse(rest), actor, seenSavedAt, legacyClient, clientSchema };
}

/** เครื่องเวอร์ชันเก่าบันทึกใบงาน: เติมช่องใหม่ที่เครื่องนั้นไม่ได้ส่งมา จากค่าที่เก็บอยู่เดิม (ทั้งระดับใบงานและรายเคลม) */
export function keepDocFields<T extends Record<string, unknown> & { claims?: Array<Record<string, unknown> & { id: string }> }>(
  next: T,
  prev: (Record<string, unknown> & { claims?: Array<Record<string, unknown> & { id: string }> }) | undefined,
  clientSchema = 0,
): T {
  if (!prev) return next;
  const keys = unknownDocKeys(clientSchema);
  const out: Record<string, unknown> = { ...next };
  for (const key of keys.job) {
    if (out[key] === undefined && prev[key] !== undefined) out[key] = prev[key];
  }
  if (Array.isArray(next.claims)) {
    out.claims = next.claims.map((claim) => {
      const old = prev.claims?.find((item) => item.id === claim.id);
      if (!old) return claim;
      const merged: Record<string, unknown> = { ...claim };
      for (const key of keys.claim) {
        if (merged[key] === undefined && old[key] !== undefined) merged[key] = old[key];
      }
      return merged;
    });
  }
  return out as T;
}

export const saveJobFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => parseSave(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, patchGarageBlob } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    const jobData = data.job;
    const qcHook: { kind: "enter" | "leave"; enteredAt: string } = { kind: "leave", enteredAt: "" };
    let qcHookOn = false;
    let historyEntry: import("@/lib/history").HistoryEntry | null = null;
    let historyError: unknown = null;
    let jobNumberNote = "";
    const { runHistoryScope, setHistoryActorHint } = await import("@/lib/mt/history-scope");
    const saved = await runHistoryScope(() => patchGarageBlob(owner, async (g) => {
      const { resolveActor, diffJob, createEntry, historyEntry: makeEntry, jobActor } = await import("@/lib/history.server");
      const prev = g.jobs.find((j) => j.id === jobData.id);
      const entering = prev?.status !== "qc" && jobData.status === "qc";
      const leaving = prev?.status === "qc" && jobData.status !== "qc";
      const enteredAt = entering ? jobData.qcEnteredAt || new Date().toISOString() : jobData.qcEnteredAt || prev?.qcEnteredAt || "";
      if (entering) {
        qcHook.kind = "enter";
        qcHook.enteredAt = enteredAt;
        qcHookOn = true;
      } else if (leaving) {
        qcHook.kind = "leave";
        qcHook.enteredAt = enteredAt;
        qcHookOn = true;
      }
      const actor = resolveActor(g.shop, await bindCreator(owner, g.shop.creators, data.actor), owner.email);
      setHistoryActorHint({ staffName: actor.staffName, deviceLabel: actor.deviceLabel });
      const stale = (g.savedAt || "") !== (data.seenSavedAt || "");
      const next = {
        ...jobData,
        driveFolderId: jobData.driveFolderId || prev?.driveFolderId || "",
        driveFiles: jobData.driveFiles?.length ? jobData.driveFiles : (prev?.driveFiles ?? []),
        album: unionStored(keepPhotoRefs(jobData.album, prev?.album), prev?.album, stale),
        afterAlbum: unionStored(keepPhotoRefs(jobData.afterAlbum, prev?.afterAlbum), prev?.afterAlbum, stale),
        partsAlbum: unionStored(keepPhotoRefs(jobData.partsAlbum, prev?.partsAlbum), prev?.partsAlbum, stale),
        damages: mergePhotoRows(
          (jobData.damages ?? []).map((row) => {
            const old = prev?.damages?.find((item) => item.id === row.id);
            return { ...row, photos: keepPhotoRefs(row.photos, old?.photos) };
          }),
          prev?.damages,
          stale,
          (row) => row.photos,
          (row, photos) => ({ ...row, photos }),
        ),
        claims: mergePhotoRows(
          (jobData.claims ?? []).map((row) => {
            const old = prev?.claims?.find((item) => item.id === row.id);
            return { ...row, album: keepPhotoRefs(row.album, old?.album) };
          }),
          prev?.claims,
          stale,
          (row) => row.album,
          (row, photos) => ({ ...row, album: photos }),
        ),
        docs: mergeDocs(
          (jobData.docs ?? []).map((doc) => {
            const old = prev?.docs?.find((item) => item.id === doc.id);
            return { ...doc, dataUrl: keepDocRef(doc.dataUrl || "", old?.dataUrl) };
          }),
          prev?.docs,
          stale,
        ),
        qcEnteredAt: enteredAt,
        createdAt: prev?.createdAt || jobData.createdAt || new Date().toISOString(),
        createdBy: prev?.createdBy,
        updatedBy: prev?.updatedBy,
      };
      if (data.legacyClient && prev) {
        Object.assign(next, keepDocFields(next as unknown as Record<string, unknown>, prev as unknown as Record<string, unknown> & { claims?: Array<Record<string, unknown> & { id: string }> }, data.clientSchema));
      }
      // ERP 1.04: ข้อมูล EMCS ที่ลบ/ย้อนกลับไปแล้ว ไม่ให้ฟื้นจากเครื่องเก่าหรือข้อมูลค้าง (ทุกเครื่อง)
      if (next.emcsTombstones?.length || prev?.emcsTombstones?.length) {
        const { job: cleaned } = applyEmcsTombstones(next as unknown as Parameters<typeof applyEmcsTombstones>[0], prev as unknown as Parameters<typeof applyEmcsTombstones>[1]);
        Object.assign(next, cleaned);
      }
      const foreign = foreignMedia(g.jobs, next.id);
      next.album = dropForeignMedia(next.album, foreign);
      next.afterAlbum = dropForeignMedia(next.afterAlbum, foreign);
      next.partsAlbum = dropForeignMedia(next.partsAlbum, foreign);
      next.damages = next.damages.map((row) => ({ ...row, photos: dropForeignMedia(row.photos, foreign) }));
      next.claims = next.claims.map((row) => ({ ...row, album: dropForeignMedia(row.album, foreign) }));
      next.docs = dropForeignDocs(next.docs, foreign);
      if (!prev) {
        const assigned = allocateJobNumber(g.jobs, next.jobNumber, next.id);
        if (assigned !== next.jobNumber) {
          next.jobNumber = assigned;
          jobNumberNote = assigned;
        }
      } else if (next.jobNumber && g.jobs.some((job) => job.id !== next.id && job.jobNumber === next.jobNumber)) {
        const assigned = allocateJobNumber(g.jobs, next.jobNumber, next.id);
        if (assigned !== next.jobNumber) {
          next.jobNumber = assigned;
          jobNumberNote = assigned;
        }
      }
      try {
        if (!prev) {
          next.createdBy = jobActor(actor);
          next.updatedBy = jobActor(actor);
          historyEntry = createEntry(next, actor);
        } else {
          const changes = diffJob(prev, next, g.customers);
          if (changes.length > 0) {
            const kind = changes.every((change) => change.kind === changes[0]?.kind) ? changes[0]!.kind : "other";
            next.updatedBy = jobActor(actor);
            historyEntry = makeEntry(next, actor, kind, changes);
          }
        }
      } catch (err) {
        historyError = err;
        if (!prev) {
          next.createdBy = jobActor(actor);
          next.updatedBy = jobActor(actor);
        }
      }
      const i = g.jobs.findIndex((j) => j.id === next.id);
      const jobs = i >= 0 ? g.jobs.map((j) => (j.id === next.id ? next : j)) : [next, ...g.jobs];
      return { ...g, jobs };
    }));
    const stored = saved.jobs.find((j) => j.id === jobData.id);
    try {
      if (historyError) throw historyError;
      if (historyEntry) {
        // โหมดฐานข้อมูล: writeBlob เขียนประวัติให้เองทุกการบันทึก (ไม่เขียนซ้ำที่นี่)
        const { appendHistory, historyInDb } = await import("@/lib/history.server");
        if (!historyInDb(owner)) await appendHistory(owner, historyEntry);
      }
    } catch (err) {
      const { noteHistoryGap } = await import("@/lib/history.server");
      await noteHistoryGap(owner, jobData.id, err instanceof Error ? err.message : "ประวัติไม่ถูกบันทึก");
    }
    try {
      const { enqueueQcOutbox, cancelQcOutbox } = await import("@/lib/qc-outbox.server");
      if (qcHookOn && qcHook.kind === "enter") {
        enqueueQcOutbox({
          ownerKey: owner.ownerKey,
          jobId: jobData.id,
          jobNumber: stored?.jobNumber || jobData.jobNumber,
          plate: stored?.plate || jobData.plate,
          qcBy: stored?.qcBy || jobData.qcBy || "",
          event: "qc_enter",
          enteredAt: qcHook.enteredAt,
        });
      } else if (qcHookOn && qcHook.kind === "leave") {
        cancelQcOutbox(owner.ownerKey, jobData.id);
      }
    } catch {
      /* จุดต่อแจ้งเตือนว่างหรือพัง ต้องไม่ทำให้บันทึกใบงานล้ม */
    }
    return {
      id: jobData.id,
      driveFolderId: stored?.driveFolderId || jobData.driveFolderId || "",
      job: stored,
      jobNumberNote,
      savedAt: saved.savedAt || "",
    };
  });

export const deleteJobFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z
      .object({
        id: z.string(),
        actor: actorHintSchema.optional().catch(undefined),
      })
      .parse(data),
  )
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, patchGarageBlob } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    let removed: Job | undefined;
    let shop = emptyShop();
    const { runHistoryScope, setHistoryActorHint } = await import("@/lib/mt/history-scope");
    await runHistoryScope(() =>
      patchGarageBlob(owner, async (g) => {
        removed = g.jobs.find((j) => j.id === data.id);
        shop = g.shop;
        const hint = data.actor ?? { staffName: "", deviceLabel: "", deviceId: "" };
        const bound = await bindCreator(owner, g.shop.creators, hint);
        setHistoryActorHint({ staffName: bound.staffName, deviceLabel: bound.deviceLabel });
        return { ...g, jobs: g.jobs.filter((j) => j.id !== data.id) };
      }),
    );
    try {
      if (removed) {
        const { resolveActor, deleteEntry, appendHistory, historyInDb } = await import("@/lib/history.server");
        // โหมดฐานข้อมูล: writeBlob เขียนประวัติ "ลบใบงาน" ให้เองแล้ว
        if (!historyInDb(owner)) {
          const hint = data.actor ?? { staffName: "", deviceLabel: "", deviceId: "" };
          const actor = resolveActor(shop, await bindCreator(owner, shop.creators, hint), owner.email);
          await appendHistory(owner, deleteEntry(removed, actor));
        }
      }
    } catch (err) {
      const { noteHistoryGap } = await import("@/lib/history.server");
      await noteHistoryGap(owner, data.id, err instanceof Error ? err.message : "ประวัติการลบไม่ถูกบันทึก");
    }
    return { id: data.id };
  });

const historyQuery = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  staffName: z.string().max(80).optional().catch(""),
  deviceId: z.string().max(80).optional().catch(""),
});

export const loadJobHistoryFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => historyQuery.extend({ jobId: z.string().min(1) }).parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, loadGarageBlob } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    const { readHistoryMonth, canSeeHistory, publicEntry } = await import("@/lib/history.server");
    const { roleOfName } = await import("@/lib/history");
    const blob = await loadGarageBlob(owner);
    const shop = blob?.shop ?? emptyShop();
    const claimed = (data.staffName || "").trim();
    const name = await bindCreator(owner, shop.creators, { staffName: claimed, deviceId: data.deviceId || "" }).then((actor) => actor.staffName);
    const role = name ? roleOfName(shop, name) || "none" : "shared";
    const job = blob?.jobs.find((item) => item.id === data.jobId);
    const showEmail = role === "owner" || role === "creator" || role === "shared";
    const entries = (await readHistoryMonth(owner, data.month))
      .filter((entry) => entry.jobId === data.jobId && canSeeHistory(role, name, job, entry))
      .map((entry) => publicEntry(entry, showEmail));
    const denied = role !== "shared" && role !== "owner" && role !== "creator" && role !== "accountant" && role !== "manager" && role !== "clerk" && !canSeeHistory(role, name, job, {
      id: "",
      at: "",
      jobId: data.jobId,
      jobNumber: job?.jobNumber || "",
      plate: job?.plate || "",
      advisor: job?.advisor || "",
      crew: [],
      createdByName: job?.createdBy?.staffName || "",
      actor: { email: "", staffName: "", role: "", deviceLabel: "" },
      action: "other",
      changes: [],
    });
    return { entries: denied ? [] : entries, denied, showEmail, month: data.month };
  });

export const loadShopHistoryFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    historyQuery
      .extend({
        from: z.string().max(20).optional().catch(""),
        to: z.string().max(20).optional().catch(""),
        jobNumber: z.string().max(40).optional().catch(""),
        kind: z.string().max(20).optional().catch(""),
      })
      .parse(data),
  )
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, loadGarageBlob } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    const { readHistoryMonth, canSeeHistory, publicEntry } = await import("@/lib/history.server");
    const { roleOfName, bangkokDay } = await import("@/lib/history");
    const blob = await loadGarageBlob(owner);
    const shop = blob?.shop ?? emptyShop();
    const jobs = new Map((blob?.jobs ?? []).map((job) => [job.id, job]));
    const claimed = (data.staffName || "").trim();
    const name = await bindCreator(owner, shop.creators, { staffName: claimed, deviceId: data.deviceId || "" }).then((actor) => actor.staffName);
    const role = name ? roleOfName(shop, name) || "none" : "shared";
    const showEmail = role === "owner" || role === "creator" || role === "shared";
    const kind = data.kind || "";
    const jobNumber = (data.jobNumber || "").trim().toLowerCase();
    const entries = (await readHistoryMonth(owner, data.month))
      .filter((entry) => canSeeHistory(role, name, jobs.get(entry.jobId), entry))
      .filter((entry) => !jobNumber || entry.jobNumber.toLowerCase().includes(jobNumber) || entry.plate.toLowerCase().includes(jobNumber))
      .filter((entry) => !kind || kind === "all" || entry.action === kind || entry.changes.some((change) => change.kind === kind))
      .filter((entry) => {
        const day = bangkokDay(entry.at);
        if (data.from && day < data.from) return false;
        if (data.to && day > data.to) return false;
        return true;
      })
      .map((entry) => publicEntry(entry, showEmail));
    return { entries, showEmail, month: data.month };
  });

export const saveBlacklistFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.array(blacklistSchema).parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, patchGarageBlob } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    let pass = 0;
    await patchGarageBlob(owner, (g) => {
      pass += 1;
      if (pass === 1) return { ...g, blacklist: data };
      const mine = new Set(data.map((entry) => entry.id));
      const added = g.blacklist.filter((entry) => !mine.has(entry.id));
      return { ...g, blacklist: [...data, ...added] };
    });
    return { ok: true as const, count: data.length };
  });

export const replaceGarageFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z
      .object({
        shop: shopSchema,
        customers: z.array(customerSchema),
        jobs: z.array(jobSchema),
        blacklist: z.array(blacklistSchema).catch([]),
      })
      .parse(data),
  )
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, replaceGarageBlob } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    await replaceGarageBlob(owner, {
      v: 1,
      ownerKey: owner.ownerKey,
      shop: emptyShop(data.shop),
      customers: data.customers,
      jobs: data.jobs,
      blacklist: data.blacklist ?? [],
      savedAt: new Date().toISOString(),
    });
    return { ok: true as const };
  });

export const cloudStatusFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { ownerFromAuth, loadGarageBlob, listGarageBackups } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    const blob = await loadGarageBlob(owner);
    const backups = await listGarageBackups(owner);
    return {
      ok: true as const,
      ownerKey: owner.email ? "email" : "user",
      savedAt: blob?.savedAt ?? "",
      jobCount: blob?.jobs.length ?? 0,
      customerCount: blob?.customers.length ?? 0,
      backupCount: backups.length,
      lastBackupAt: backups[0]?.savedAt ?? "",
      backups,
    };
  });

export const createBackupFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { ownerFromAuth, createGarageBackup } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    const backups = await createGarageBackup(owner);
    return { ok: true as const, backups };
  });

export const restoreBackupFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ id: z.string().min(1) }).parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, restoreGarageBackup } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    const blob = await restoreGarageBackup(owner, data.id);
    return {
      shop: emptyShop(blob.shop),
      customers: blob.customers.filter((c) => Boolean(c?.id)),
      jobs: blob.jobs.flatMap((job) => {
        const parsed = jobSchema.safeParse(job);
        return parsed.success ? [parsed.data] : [];
      }),
      blacklist: (blob.blacklist ?? []).flatMap((row) => {
        const parsed = blacklistSchema.safeParse(row);
        return parsed.success ? [parsed.data] : [];
      }),
      savedAt: blob.savedAt,
    };
  });

export const downloadBackupFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ id: z.string().min(1) }).parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth, loadGarageBackup } = await cloud();
    const owner = await ownerFromAuth(ctx(context));
    const blob = await loadGarageBackup(owner, data.id);
    return blob;
  });

export const sampleGarage = {
  shop: SEED_SHOP,
  customers: SEED_CUSTOMERS,
  jobs: SEED_JOBS,
  blacklist: SEED_BLACKLIST,
};
