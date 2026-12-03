/**
 * ใบรับรถ + ใบแจ้งหนี้/ใบวางบิล — ตัวช่วยข้อมูลเอกสารพิมพ์
 * ยอดเงินใช้ตรรกะเดิมของแอป: เคลม EMCS ใช้ claimTotals (VAT 7% แบบเดียวกับหน้าเคลม),
 * งานเงินสด / เคลมกรอกมือ ไม่คิด VAT (แอปเดิมไม่มี VAT สำหรับงานเหล่านี้).
 */
import { claimTotals } from "./claim-totals";
import { jobClaims } from "./claims";
import { mergeCashPartLines } from "./parts";
import { chargeRows } from "./side-charges";
import type { InsuranceClaim, Job, JobIntakeInfo, JobInvoiceDoc, JobQuote, JobStatus, QuoteLine, ShopDocSettings, ShopInfo } from "./types";

export const DEFAULT_INTAKE_TERMS = [
  "ลูกค้าควรนำทรัพย์สินมีค่าออกจากรถก่อนส่งซ่อม อู่รับผิดชอบเฉพาะทรัพย์สินที่ระบุไว้ในใบรับรถนี้เท่านั้น",
  "ราคาและรายการซ่อมเป็นการประเมินเบื้องต้น หากตรวจพบความเสียหายเพิ่มเติม อู่จะแจ้งลูกค้าและขอความยินยอมก่อนดำเนินการ",
  "วันนัดรับรถเป็นวันที่คาดการณ์ อาจเปลี่ยนแปลงได้ตามการรออะไหล่ การอนุมัติจากบริษัทประกัน หรือความเสียหายที่พบเพิ่ม",
  "งานเคลมประกัน ลูกค้าเป็นผู้ชำระค่าเสียหายส่วนแรก (Deductible) และค่าใช้จ่ายในรายการที่บริษัทประกันไม่อนุมัติ",
  "อะไหล่เก่าที่ถอดเปลี่ยน หากลูกค้าต้องการรับคืนต้องแจ้งไว้ในใบรับรถ ยกเว้นงานเคลมที่ต้องส่งคืนบริษัทประกันตามเงื่อนไข",
  "อู่อาจทดลองขับรถในระยะทางที่จำเป็นเพื่อตรวจสอบอาการก่อนและหลังซ่อม",
  "เมื่ออู่แจ้งว่ารถซ่อมเสร็จ ขอให้ลูกค้ามารับรถภายใน 7 วัน หากเกินกำหนด อู่ขอสงวนสิทธิ์คิดค่าฝากจอดตามอัตราที่อู่กำหนด",
  "ลูกค้าต้องชำระค่าใช้จ่ายส่วนที่เป็นของลูกค้าให้ครบถ้วนก่อนรับรถ",
  "การรับประกันงานซ่อมเป็นไปตามเงื่อนไขของอู่ ไม่ครอบคลุมความเสียหายจากอุบัติเหตุครั้งใหม่ การใช้งานผิดวิธี หรือการนำไปซ่อมที่อื่น",
  "ลูกค้าควรตรวจสอบสภาพรถก่อนรับมอบ การลงชื่อรับรถถือว่าลูกค้าได้ตรวจสอบและยอมรับสภาพรถแล้ว",
].join("\n");

export function shopDocs(shop: ShopInfo): ShopDocSettings {
  const d = shop.docs;
  return {
    taxId: d?.taxId ?? "",
    branch: d?.branch ?? "",
    lineId: d?.lineId ?? "",
    email: d?.email ?? "",
    bankAccounts: d?.bankAccounts ?? "",
    intakeTerms: d?.intakeTerms ?? "",
  };
}

export function intakeTerms(shop: ShopInfo): string[] {
  const text = shopDocs(shop).intakeTerms.trim() || DEFAULT_INTAKE_TERMS;
  return text.split("\n").map((t) => t.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean);
}

export type IntakeField = keyof Omit<JobIntakeInfo, "showEstimate" | "signDate">;
export type IntakeDraft = Omit<JobIntakeInfo, "showEstimate" | "emcsIntakeNo" | "signDate"> & { emcsIntakeNo: string; showEstimate: boolean };

/** ข้อความที่อาจเป็นเรื่องเงิน/ภายใน — ไม่ดึงลงใบรับรถ */
const MONEYISH = /ราคา|บาท|อนุมัติ|ใบเคลม|ขอแก้ไข|เสนอพิจารณา|\d{1,3}(,\d{3})+|\d+\.\d{2}/;

/** ชื่อลูกค้าบนเอกสาร: ใช้ชื่อในข้อมูลลูกค้า ถ้าว่างใช้ผู้เอาประกันจาก EMCS */
export function docCustomerName(customerName: string | undefined, claims: InsuranceClaim[]): { name: string; fromInsured: boolean } {
  const own = (customerName ?? "").trim();
  if (own) return { name: own, fromInsured: false };
  const insured = claims.map((c) => (c.insuredName ?? "").trim()).find(Boolean) ?? "";
  return { name: insured, fromInsured: Boolean(insured) };
}

/** ลักษณะความเสียหายจาก EMCS → รายการ "ชิ้นส่วน : อาการ" (ตัดหัวข้อหมวด/ข้อความเรื่องราคา/ซ้ำ) */
export function emcsConditionLines(claims: InsuranceClaim[]): string[] {
  const out: string[] = [];
  for (const c of claims) {
    for (const raw of (c.damageNotes ?? "").split("\n")) {
      const line = raw.trim();
      if (!line || /^\[.*\]$/.test(line) || MONEYISH.test(line)) continue;
      if (!out.includes(line)) out.push(line);
    }
  }
  return out;
}

export type IntakeSources = Partial<Record<IntakeField, string>>;

/** ค่าเริ่มต้นใบรับรถ: ใช้ค่าที่บันทึกไว้ก่อน ถ้ายังไม่เคยบันทึก ดึงจากใบงาน / ใบเคลม / EMCS */
export function intakeDefaults(job: Job, claims: InsuranceClaim[]): { draft: IntakeDraft; auto: IntakeDraft; sources: IntakeSources } {
  const saved = job.intake ?? {};
  const insurance = job.jobType === "insurance";
  const sources: IntakeSources = {};
  const damages = (job.damages ?? []).map((d) => [d.areaCustom || d.area, d.description].filter(Boolean).join(" : ")).filter(Boolean);
  let complaint = "";
  let condition = "";
  if (insurance) {
    // งานประกัน: "รถเป็นอะไรมา" เว้นว่างให้พนักงานเขียนสาเหตุเอง (EMCS ไม่มีสาเหตุ)
    const lines = [...emcsConditionLines(claims), ...damages.filter((d) => !emcsConditionLines(claims).includes(d))];
    condition = lines.join("\n");
    if (lines.length) sources.condition = [emcsConditionLines(claims).length ? "ลักษณะความเสียหายจาก EMCS" : "", damages.length ? "จุดเสียหายในใบงาน" : ""].filter(Boolean).join(" + ");
  } else {
    const wants = (job.damages ?? []).map((d) => { const a = d.areaCustom || d.area; return a && d.description ? `${a} (${d.description})` : a || d.description; }).filter(Boolean);
    complaint = wants.length ? `ซ่อม: ${wants.join(", ")}` : "";
    if (damages.length) sources.complaint = "จุดเสียหายในใบงาน";
  }
  const auto: IntakeDraft = {
    plateProvince: "", engineNo: "", fuelLevel: "", complaint, valuables: "", condition, headTech: "", remarks: "",
    emcsIntakeNo: "", showEstimate: false,
  };
  const pick = (k: IntakeField) => (saved[k] !== undefined ? String(saved[k]) : String(auto[k] ?? ""));
  const draft: IntakeDraft = {
    plateProvince: pick("plateProvince"), engineNo: pick("engineNo"), fuelLevel: pick("fuelLevel"), complaint: pick("complaint"),
    valuables: pick("valuables"), condition: pick("condition"), headTech: pick("headTech"), remarks: pick("remarks"),
    emcsIntakeNo: saved.emcsIntakeNo ?? "", showEstimate: saved.showEstimate === true,
  };
  if (saved.plateProvince && jobHasEmcs(job)) sources.plateProvince = "EMCS (ทะเบียน)";
  for (const k of ["complaint", "condition"] as IntakeField[]) if (saved[k] !== undefined) delete sources[k];
  return { draft, auto, sources };
}

export type InvoiceLine = { no: number; code: string; description: string; qty: number; unit: string; price: number; total: number; group?: string };
export type InvoiceTotalRow = { label: string; amount: number; strong?: boolean };
export type InvoiceBill = {
  billTo: string;
  kind: "insurer" | "customer";
  claim?: InsuranceClaim;
  lines: InvoiceLine[];
  totals: InvoiceTotalRow[];
  net: number;
  vat: boolean;
  source: string;
  /** งานเงินสด: ค่าแรงซ้าย อะไหล่ขวา */
  columns?: { labor: InvoiceLine[]; parts: InvoiceLine[]; priced: boolean };
};

const KIND_UNIT: Record<string, string> = { labor: "งาน", part: "ชิ้น", other: "รายการ" };
const KIND_GROUP: Record<string, string> = { labor: "ค่าแรง", part: "ค่าอะไหล่", other: "ค่าใช้จ่ายอื่น" };
const r2 = (n: number) => Math.round(n * 100) / 100;

export function billOptions(job: Job, claims: InsuranceClaim[]): Array<{ value: string; label: string }> {
  const out: Array<{ value: string; label: string }> = [];
  if (job.jobType === "insurance") {
    claims.forEach((c, i) => out.push({ value: `insurer:${c.id}`, label: `บริษัทประกัน — ${c.insuranceCompany || job.insuranceCompany || "ไม่ระบุ"}${claims.length > 1 ? ` (เคลม ${i + 1})` : ""}` }));
    out.push({ value: "customer", label: "ลูกค้า — ค่าเสียหายส่วนแรก / ค่าใช้จ่ายส่วนลูกค้า" });
  } else {
    out.push({ value: "customer", label: "ลูกค้า (งานเงินสด)" });
  }
  for (const extra of job.extraInvoices ?? []) out.push({ value: `extra:${extra.id}`, label: extra.title || "ใบแจ้งหนี้เพิ่ม" });
  return out;
}

export function buildBill(job: Job, claims: InsuranceClaim[], billTo: string): InvoiceBill {
  const opts = billOptions(job, claims);
  const pick = opts.some((o) => o.value === billTo) ? billTo : opts[0].value;
  if (pick.startsWith("extra:")) {
    return { billTo: pick, kind: "customer", lines: [], totals: [{ label: "ยอดสุทธิ", amount: 0, strong: true }], net: 0, vat: false, source: "ใบที่เพิ่มเอง — เพิ่มหรือลบรายการได้", columns: { labor: [], parts: [], priced: true } };
  }
  if (pick.startsWith("insurer:")) {
    const claim = claims.find((c) => `insurer:${c.id}` === pick) ?? claims[0];
    const emcsLines = (claim.lines ?? []).filter((l) => (Number(l.approved) || 0) !== 0);
    if (emcsLines.length > 0) {
      const order = ["labor", "part", "other"];
      const sorted = [...emcsLines].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.no - b.no);
      const lines = sorted.map((l, i) => {
        const qty = Number(l.qty) || 1;
        return { no: i + 1, code: l.partNo || "", description: l.item, qty, unit: KIND_UNIT[l.kind] ?? "รายการ", price: r2(l.approved / qty), total: l.approved, group: KIND_GROUP[l.kind] };
      });
      const t = claimTotals(claim).insurer;
      const adj = r2(t.beforeVat - t.sum);
      const totals: InvoiceTotalRow[] = [{ label: "รวมเป็นเงิน", amount: t.sum }];
      if (adj !== 0) totals.push({ label: adj < 0 ? "ส่วนลด" : "ปรับยอด", amount: adj });
      totals.push({ label: "ราคาก่อนภาษีมูลค่าเพิ่ม", amount: t.beforeVat }, { label: "ภาษีมูลค่าเพิ่ม 7%", amount: t.vat }, { label: "รวมทั้งสิ้น", amount: t.total });
      if (claim.deductibleCollected && t.deductible) totals.push({ label: "หัก ค่าเสียหายส่วนแรก (ลูกค้าชำระเอง)", amount: -t.deductible });
      return { billTo: pick, kind: "insurer", claim, lines, totals, net: t.net, vat: true, source: "รายการอนุมัติจาก EMCS (ฝั่งบริษัทประกัน) — ยอดคำนวณแบบเดียวกับหน้าเคลม" };
    }
    const approved = claim.paidAmount || 0;
    const amount = approved > 0 ? approved : Math.max(0, (claim.quotedPrice || 0) - (claim.discount || 0));
    const lines = [{ no: 1, code: claim.claimNumber || "", description: `ค่าซ่อมตามเคลม${claim.claimNumber ? ` เลขที่ ${claim.claimNumber}` : ""}${approved > 0 ? " (ยอดอนุมัติ)" : " (ราคาเสนอ)"}`, qty: 1, unit: "งาน", price: amount, total: amount }];
    return { billTo: pick, kind: "insurer", claim, lines, totals: [{ label: "ยอดสุทธิ", amount, strong: true }], net: amount, vat: false, source: "เคลมกรอกมือ ไม่มีรายการ EMCS — ใช้ยอดอนุมัติ/ราคาเสนอ ไม่คิด VAT (แอปเดิมไม่มี VAT สำหรับเคลมกรอกมือ)" };
  }
  // ลูกค้า
  const lines: InvoiceLine[] = [];
  let total = 0;
  if (job.jobType === "insurance") {
    claims.forEach((c) => {
      const ded = c.deductibleCollected ? c.deductible?.insurer || c.deductible?.garage || 0 : 0;
      for (const row of chargeRows(c)) {
        if (!row.amount) continue;
        const label = row.label === "ค่า EX" && ded && row.amount === ded ? `ค่าเสียหายส่วนแรก (Deductible)${c.claimNumber ? ` เคลม ${c.claimNumber}` : ""}` : row.label;
        lines.push({ no: lines.length + 1, code: "", description: label, qty: 1, unit: "รายการ", price: row.amount, total: row.amount });
        total += row.amount;
      }
    });
    for (const line of job.cashLines ?? []) {
      const price = Number(line.approved) || 0;
      if (!line.name?.trim() && !price) continue;
      lines.push({ no: lines.length + 1, code: "", description: line.name?.trim() || "งานเงินสด", qty: 1, unit: line.kind === "labor" ? "งาน" : "รายการ", price, total: price, group: line.kind === "labor" ? "ค่าแรง" : "อะไหล่" });
      total += price;
    }
    total = r2(total);
    const labor = lines.filter((line) => line.group === "ค่าแรง");
    const parts = lines.filter((line) => line.group !== "ค่าแรง");
    const columns = lines.some((line) => line.group === "ค่าแรง" || line.group === "อะไหล่")
      ? { labor, parts, priced: lines.some((line) => line.total > 0) }
      : undefined;
    const cash = (job.cashLines ?? []).some((line) => (Number(line.approved) || 0) > 0 || line.name?.trim());
    return {
      billTo: pick,
      kind: "customer",
      lines,
      totals: [{ label: "ยอดสุทธิ", amount: total, strong: true }],
      net: total,
      vat: false,
      source: cash ? "งานเงินสดที่เพิ่มในเคลม/กำไร รวมกับค่าใช้จ่ายส่วนลูกค้า ไม่คิด VAT" : "ค่าใช้จ่ายส่วนลูกค้าจากตารางค่าใช้จ่ายเสริมของเคลม (รวมค่าเสียหายส่วนแรกที่บันทึกเป็นค่า EX)",
      ...(columns ? { columns } : {}),
    };
  } else {
    const repair = job.quotedPrice || 0;
    const synced = mergeCashPartLines(job.damages ?? [], job.partLines ?? []).filter((line) => line.name.trim() || line.approved || line.bought);
    const labor: InvoiceLine[] = [];
    const parts: InvoiceLine[] = [];
    for (const line of synced) {
      const kind = line.kind === "labor" ? "labor" : "part";
      const bucket = kind === "labor" ? labor : parts;
      const price = Number(line.approved) || 0;
      bucket.push({ no: bucket.length + 1, code: "", description: line.name || (kind === "labor" ? "ค่าแรง" : "อะไหล่"), qty: 1, unit: kind === "labor" ? "งาน" : "รายการ", price, total: price, group: kind === "labor" ? "ค่าแรง" : "อะไหล่" });
    }
    const columns = synced.length ? { labor, parts, priced: synced.some((line) => (Number(line.approved) || 0) > 0) } : undefined;
    const itemNet = columns ? (columns.priced ? r2(synced.reduce((sum, line) => sum + (Number(line.approved) || 0), 0)) : repair) : repair;
    const lines: InvoiceLine[] = [];
    if (columns) lines.push(...labor, ...parts);
    else if (repair) {
      const areas = (job.damages ?? []).map((d) => d.areaCustom || d.area).filter(Boolean);
      lines.push({ no: 1, code: "", description: `ค่าซ่อมตามที่ตกลง${areas.length ? ` (${areas.join(", ")})` : ""}`, qty: 1, unit: "งาน", price: repair, total: repair });
    }
    for (const row of chargeRows({ charges: job.charges })) {
      if (!row.amount) continue;
      lines.push({ no: lines.length + 1, code: "", description: row.label, qty: 1, unit: "รายการ", price: row.amount, total: row.amount, group: "ค่าใช้จ่ายเสริม" });
    }
    const extra = lines.filter((line) => line.group === "ค่าใช้จ่ายเสริม").reduce((sum, line) => sum + line.total, 0);
    const discount = job.discount || 0;
    const net = Math.max(0, itemNet - discount) + extra;
    const totals: InvoiceTotalRow[] = [];
    if (columns?.priced) {
      totals.push({ label: "ค่าแรง", amount: r2(labor.reduce((sum, line) => sum + line.total, 0)) }, { label: "อะไหล่", amount: r2(parts.reduce((sum, line) => sum + line.total, 0)) });
    } else if (itemNet) totals.push({ label: "ราคาที่ตกลง", amount: itemNet });
    if (extra) totals.push({ label: "ค่าใช้จ่ายเสริม", amount: extra });
    if (discount) totals.push({ label: "ส่วนลด", amount: -discount });
    totals.push({ label: "ยอดสุทธิ", amount: net, strong: true });
    const source = columns
      ? columns.priced
        ? "งานเงินสด: ราคาลูกค้าแยกค่าแรงกับอะไหล่จากตารางความเสียหาย ไม่ใช้ยอดก้อนราคาเสนอ"
        : "งานเงินสด: แสดงรายการค่าแรง/อะไหล่จากความเสียหาย ยอดยังใช้ราคาที่ตกลงเพราะยังไม่ใส่ราคารายการ"
      : "งานเงินสด: ราคาที่ตกลง + ค่าใช้จ่ายเสริม (แอปเดิมไม่คิด VAT งานเงินสด)";
    return { billTo: pick, kind: "customer", lines, totals, net, vat: false, source, ...(columns ? { columns } : {}) };
  }
}

/** ตัวเลข → ข้อความภาษาไทย เช่น 1250.50 → "หนึ่งพันสองร้อยห้าสิบบาทห้าสิบสตางค์" */
export function bahtText(value: number): string {
  const n = Math.round(Math.abs(value) * 100);
  const bahtPart = Math.floor(n / 100);
  const satang = n % 100;
  const digits = ["ศูนย์", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"];
  const places = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน"];
  const group = (num: number): string => {
    const s = String(num);
    let out = "";
    for (let i = 0; i < s.length; i++) {
      const d = Number(s[i]);
      const pos = s.length - i - 1;
      if (d === 0) continue;
      if (pos === 1 && d === 1) out += "สิบ";
      else if (pos === 1 && d === 2) out += "ยี่สิบ";
      else if (pos === 0 && d === 1 && s.length > 1) out += "เอ็ด";
      else out += digits[d] + places[pos];
    }
    return out;
  };
  const read = (num: number): string => {
    if (num === 0) return "";
    const millions = Math.floor(num / 1_000_000);
    const rest = num % 1_000_000;
    return (millions ? read(millions) + "ล้าน" : "") + group(rest);
  };
  const b = bahtPart ? read(bahtPart) + "บาท" : satang ? "" : "ศูนย์บาท";
  const text = b + (satang ? read(satang) + "สตางค์" : "ถ้วน");
  return (value < 0 ? "ลบ" : "") + text;
}

export function money2(n: number): string {
  return new Intl.NumberFormat("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(n) ? n : 0);
}

function quoteDay(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
}

/** ใบเสนอราคาเริ่มต้นจากรายการในใบงาน พนักงานแก้ทับได้ */
export function defaultQuote(job: Job, customer?: { name?: string; phone?: string; address?: string }): JobQuote {
  const labor: QuoteLine[] = [];
  const parts: QuoteLine[] = [];
  const push = (kind: "labor" | "part", name: string, qty: number, unit: string, price: number) => {
    const text = name.trim();
    if (!text && !price) return;
    const bucket = kind === "labor" ? labor : parts;
    bucket.push({ id: `${kind}-${bucket.length + 1}`, name: text, qty: qty > 0 ? qty : 1, unit, price: r2(price) });
  };
  if (job.jobType === "insurance") {
    for (const claim of jobClaims(job)) {
      for (const line of claim.lines ?? []) {
        const qty = Number(line.qty) || 1;
        const total = Number(line.quoted) || 0;
        if (!line.item?.trim() && !total) continue;
        const kind = line.kind === "labor" ? "labor" : "part";
        push(kind, line.item, qty, kind === "labor" ? "งาน" : line.kind === "part" ? "ชิ้น" : "รายการ", qty ? total / qty : total);
      }
    }
  }
  if (!labor.length && !parts.length) {
    for (const line of mergeCashPartLines(job.damages ?? [], job.partLines ?? [])) {
      if (!line.name.trim() && !(line.approved || 0)) continue;
      const kind = line.kind === "labor" ? "labor" : "part";
      push(kind, line.name, 1, kind === "labor" ? "งาน" : "รายการ", Number(line.approved) || 0);
    }
  }
  return {
    docNo: `QT-${job.jobNumber || job.id.slice(0, 8)}`,
    issuedAt: quoteDay(),
    validUntil: quoteDay(15),
    customerName: customer?.name || "",
    phone: customer?.phone || "",
    address: customer?.address || "",
    plate: [job.plate, job.intake?.plateProvince].filter(Boolean).join(" "),
    vehicle: [job.brand, job.model, job.variant, job.year].filter(Boolean).join(" "),
    note: "",
    labor,
    parts,
  };
}

export function quoteLineTotal(line: { qty?: number; price?: number }): number {
  return r2((Number(line.qty) || 0) * (Number(line.price) || 0));
}

export function defaultInvoiceNo(job: Job, billTo = ""): string {
  const base = `INV-${job.jobNumber || job.id.slice(0, 8)}`;
  if (job.jobType === "insurance" && billTo === "customer") return `${base}-C`;
  // เคลมใบที่ 2 ขึ้นไปของรถคันเดียวกัน ได้เลขต่อท้าย -2, -3 …
  const idx = billTo.startsWith("insurer:") ? jobClaims(job).findIndex((c) => `insurer:${c.id}` === billTo) : -1;
  return idx > 0 ? `${base}-${idx + 1}` : base;
}

/** ปุ่ม/ป็อปอัพใบแจ้งหนี้แสดงตั้งแต่ "พร้อมส่ง" (ready) เป็นต้นไป: ready → delivered → recovered (ไม่รวม cancelled) */
export const INVOICE_STATUSES: ReadonlyArray<JobStatus> = ["ready", "delivered", "recovered"];
export function invoiceReady(status: JobStatus): boolean {
  return INVOICE_STATUSES.includes(status);
}

/** รายการในใบแจ้งหนี้ แยกค่าแรง/อะไหล่ เพื่อให้พนักงานเพิ่มหรือลบได้ */
export function invoiceLinesFromBill(bill: InvoiceBill): { labor: QuoteLine[]; parts: QuoteLine[] } {
  const labor: QuoteLine[] = [];
  const parts: QuoteLine[] = [];
  const take = (kind: "labor" | "part", line: InvoiceLine) => {
    const qty = Number(line.qty) || 1;
    const row: QuoteLine = {
      id: `${kind}-${line.no}-${labor.length + parts.length + 1}`,
      name: line.description || "",
      qty,
      unit: line.unit || (kind === "labor" ? "งาน" : "รายการ"),
      price: r2((Number(line.total) || 0) / qty),
    };
    (kind === "labor" ? labor : parts).push(row);
  };
  if (bill.columns) {
    for (const line of bill.columns.labor) take("labor", line);
    for (const line of bill.columns.parts) take("part", line);
    return { labor, parts };
  }
  for (const line of bill.lines) take(line.group === "ค่าแรง" ? "labor" : "part", line);
  return { labor, parts };
}

/** ยอดใบแจ้งหนี้จากรายการที่พนักงานแก้ ไม่ไปเปลี่ยนยอดในหน้าเคลม */
export function billFromQuoteLines(bill: InvoiceBill, labor: QuoteLine[], parts: QuoteLine[]): InvoiceBill {
  const toLine = (line: QuoteLine, index: number, group: string): InvoiceLine => {
    const qty = Number(line.qty) || 0;
    const price = Number(line.price) || 0;
    return { no: index + 1, code: "", description: line.name || "—", qty, unit: line.unit || "รายการ", price, total: r2(qty * price), group };
  };
  const laborLines = labor.map((line, index) => toLine(line, index, "ค่าแรง"));
  const partLines = parts.map((line, index) => toLine(line, index, "อะไหล่"));
  const laborTotal = r2(laborLines.reduce((sum, line) => sum + line.total, 0));
  const partsTotal = r2(partLines.reduce((sum, line) => sum + line.total, 0));
  const net = r2(laborTotal + partsTotal);
  return {
    ...bill,
    lines: [...laborLines, ...partLines],
    columns: { labor: laborLines, parts: partLines, priced: true },
    totals: [
      { label: "รวมค่าแรง", amount: laborTotal },
      { label: "รวมอะไหล่", amount: partsTotal },
      { label: "ยอดสุทธิ", amount: net, strong: true },
    ],
    net,
    vat: false,
    source: "รายการที่พนักงานเพิ่มหรือลบในใบนี้ ไม่ทับยอดในหน้าเคลม",
  };
}

export function withInvoiceEdits(job: Job, bill: InvoiceBill): InvoiceBill {
  const saved = savedInvoiceDoc(job, bill.billTo);
  if (!saved?.linesEdited) return bill;
  return billFromQuoteLines(bill, saved.labor ?? [], saved.parts ?? []);
}

/** ใบแจ้งหนี้ที่ใบงานนี้ควรออก: ประกันต่อเคลม + ลูกค้า (งานประกันเฉพาะเมื่อมียอดส่วนลูกค้า, งานเงินสดเสมอ) + ใบที่เพิ่มเอง ยกเว้นใบที่เอาออกจากรายการ */
export function invoiceTargets(job: Job): Array<{ value: string; label: string; bill: InvoiceBill }> {
  const claims = jobClaims(job);
  const skip = new Set(job.invoiceSkip ?? []);
  return billOptions(job, claims)
    .filter((o) => !skip.has(o.value))
    .map((o) => ({ ...o, bill: withInvoiceEdits(job, buildBill(job, claims, o.value)) }))
    .filter((o) => o.value.startsWith("extra:") || !(o.value === "customer" && job.jobType === "insurance" && o.bill.net <= 0));
}

/** ใบงานนี้มีข้อมูลจาก EMCS (1.03 เก็บที่ใบงาน, 1.04 เก็บรายเคลม) */
export function jobHasEmcs(job: Job): boolean {
  return Boolean(job.emcsImport) || jobClaims(job).some((c) => c.source === "emcs");
}

/** หัวเอกสารใบแจ้งหนี้ที่บันทึกไว้ของผู้รับวางบิลนี้ (1.04 แยกตามผู้รับวางบิล; ถ้าไม่มี ใช้ของ 1.03 เมื่อผู้รับวางบิลตรงกัน) */
export function savedInvoiceDoc(job: Job, billTo: string): JobInvoiceDoc | undefined {
  return job.invoiceDocs?.[billTo] ?? (job.invoiceDoc && job.invoiceDoc.billTo === billTo ? job.invoiceDoc : undefined);
}

/** ข้อมูลประกันรวมทุกเคลมสำหรับใบรับรถ */
export function intakeClaimSummary(job: Job, claims: InsuranceClaim[]) {
  const dates = (pick: (c: InsuranceClaim) => string | undefined) => claims.map(pick).filter((d): d is string => Boolean(d)).sort();
  const pickups = dates((c) => c.pickupAt);
  const carIns = dates((c) => c.carInAt);
  const days = claims.map((c) => Number(c.repairDays) || 0);
  const intakeNos = claims.map((c, i) => c.emcsIntakeNo || (i === 0 ? job.intake?.emcsIntakeNo : "") || "").filter(Boolean);
  return {
    pickup: job.promisedAt || pickups.at(-1) || "",
    pickupFromEmcs: !job.promisedAt && pickups.length > 0,
    carIn: carIns[0] || "",
    repairDays: Math.max(0, ...days),
    intakeNos: [...new Set(intakeNos)],
    claimNos: claims.map((c, i) => c.claimNumber || (i === 0 ? job.claimNumber : "") || "").filter(Boolean),
  };
}
