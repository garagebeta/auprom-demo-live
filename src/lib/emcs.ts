/**
 * parse the EMCS "สรุปค่าใช้จ่าย" print page
 * pasted from the clipboard (Ctrl+A, Ctrl+C on frmSummary_Print.aspx).
 * HTML table cells are preferred; tab-separated text is the fallback.
 */
import type { ClaimLine, ClaimLumps, ClaimTotals, InsuranceClaim } from "./types";
import { mapInsurerName } from "./insurer-map";

export type EmcsLabor = {
  no: number;
  item: string;
  damage: string;
  quotedLevel: string;
  quoted: number;
  approvedLevel: string;
  approved: number;
  round: string;
  status: string;
};
export type EmcsPart = {
  no: number;
  partNo: string;
  item: string;
  fullPrice: number;
  qty: number;
  quotedType: string;
  quoted: number;
  approvedType: string;
  discountPct: number;
  approved: number;
  supplier: string;
  round: string;
  status: string;
};
export type EmcsOther = { no: number; item: string; quoted: number; approved: number; round: string; status: string; raw: string[] };
export type Pair = { garage: number; insurer: number };
export type EmcsSection = { sum?: Pair; lump?: Pair; net?: Pair };
export type EmcsCheck = { label: string; side: "อู่" | "ประกัน" | "-"; expected: number; got: number; ok: boolean };
export type EmcsClaim = {
  source: "html" | "text";
  header: Record<string, string>;
  eclaim: string;
  claimNo: string;
  notifyNo: string;
  policyNo: string;
  insurer: string;
  insured: string;
  plate: string;
  province: string;
  brand: string;
  model: string;
  variant: string;
  vin: string;
  createdAt: string;
  quotedAt: string;
  status: string;
  labor: EmcsLabor[];
  parts: EmcsPart[];
  other: EmcsOther[];
  laborSec: EmcsSection;
  partsSec: EmcsSection;
  otherSec: EmcsSection;
  totals: Record<string, Pair>;
  dates: Record<string, string>;
  comments: Array<{ when: string; by: string; text: string }>;
  damageNotes: string[];
  unknownRows: string[];
  /** Lump-sum adjustment EMCS did not print as a row: section net minus line sum. */
  implied: Array<{ section: string; side: "อู่" | "ประกัน"; amount: number }>;
  checks: EmcsCheck[];
};

const clean = (s: string) => s.replace(/\u00a0/g, " ").replace(/[ \t\r\n]+/g, " ").trim();
export function num(s: string | undefined): number | null {
  if (s == null) return null;
  const t = clean(s).replace(/^\(.*?\)\s*/, "");
  if (!/^-?[\d,]+(\.\d+)?$/.test(t)) return null;
  return Number(t.replace(/,/g, ""));
}
const level = (s: string | undefined) => (s ? (clean(s).match(/^\((.*?)\)/)?.[1] ?? "") : "");
const isItemNo = (s: string | undefined) => /^\d+\s*\.$/.test(clean(s ?? ""));
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Rows of cells from clipboard HTML (direct <td>/<th> of rows without nested tables). */
export function rowsFromHtml(html: string): string[][] {
  if (typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out: string[][] = [];
  doc.querySelectorAll("tr").forEach((tr) => {
    if (tr.querySelector("table")) return;
    const cells = Array.from(tr.children)
      .filter((c) => c.tagName === "TD" || c.tagName === "TH")
      .map((c) => clean((c as HTMLElement).innerText ?? c.textContent ?? ""));
    if (cells.some(Boolean)) out.push(cells);
  });
  return out;
}

export function rowsFromText(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((l) => l.split("\t").map(clean))
    .filter((c) => c.some(Boolean));
}

type Sec = null | "labor" | "parts" | "other" | "tot" | "dates" | "cm" | "notes";

export function parseEmcsRows(rows: string[][], source: "html" | "text"): EmcsClaim {
  const c: EmcsClaim = {
    source, header: {}, eclaim: "", claimNo: "", notifyNo: "", policyNo: "", insurer: "", insured: "",
    plate: "", province: "", brand: "", model: "", variant: "", vin: "", createdAt: "", quotedAt: "", status: "",
    labor: [], parts: [], other: [], laborSec: {}, partsSec: {}, otherSec: {}, totals: {}, dates: {},
    comments: [], damageNotes: [], unknownRows: [], implied: [], checks: [],
  };
  let sec: Sec = null;
  for (const cells of rows) {
    const first = cells.find(Boolean) ?? "";
    const joined = cells.filter(Boolean).join(" | ");
    if (/^รายการค่าแรง/.test(first)) { sec = "labor"; continue; }
    if (/^รายการค่าอะไหล่/.test(first)) { sec = "parts"; continue; }
    if (/^รายการค่าใช้จ่ายอื่น/.test(first)) { sec = "other"; continue; }
    if (/^สรุปยอดรวม/.test(first)) { sec = "tot"; continue; }
    if (/^ข้อมูลการรับ-ส่งรถ/.test(first)) { sec = "dates"; continue; }
    if (/^ความคิดเห็น/.test(first)) { sec = "cm"; continue; }
    if (/^ไม่มีรายการ/.test(first)) continue;
    if (sec === null) {
      for (let i = 0; i < cells.length - 1; i++) {
        const k = cells[i];
        if (k.endsWith(":") && k.slice(0, -1).trim()) c.header[k.slice(0, -1).trim()] = cells[i + 1] ?? "";
      }
      continue;
    }
    const nums = cells.map(num).filter((n): n is number => n !== null);
    if (sec === "labor" || sec === "parts" || sec === "other") {
      const target = sec === "labor" ? c.laborSec : sec === "parts" ? c.partsSec : c.otherSec;
      if (isItemNo(cells[0])) {
        const no = parseInt(cells[0], 10);
        if (sec === "labor") {
          c.labor.push({
            no, item: cells[1] ?? "", damage: cells[2] ?? "",
            quotedLevel: level(cells[4]), quoted: num(cells[5]) ?? num(cells[4]) ?? 0,
            approvedLevel: level(cells[6]), approved: num(cells[7]) ?? num(cells[6]) ?? 0,
            round: cells[9] ?? "", status: cells[10] ?? "",
          });
        } else if (sec === "parts") {
          c.parts.push({
            no, partNo: cells[1] ?? "", item: cells[2] ?? "", fullPrice: num(cells[3]) ?? 0, qty: num(cells[4]) ?? 1,
            quotedType: level(cells[5]), quoted: num(cells[6]) ?? num(cells[5]) ?? 0,
            approvedType: level(cells[7]), discountPct: num(cells[8]) ?? 0, approved: num(cells[9]) ?? num(cells[7]) ?? 0,
            supplier: cells[10] ?? "", round: cells[11] ?? "", status: cells[12] ?? "",
          });
        } else {
          // Layout of other-expense rows varies: take name + last two money cells.
          const money = cells.slice(2).map(num).filter((n): n is number => n !== null);
          c.other.push({
            no, item: cells[1] ?? "", quoted: money.length >= 2 ? money[money.length - 2] : money[0] ?? 0,
            approved: money.length >= 1 ? money[money.length - 1] : 0, round: "", status: cells[cells.length - 1] ?? "", raw: cells,
          });
        }
        continue;
      }
      if (nums.length >= 2) {
        const pair = { garage: nums[0], insurer: nums[1] };
        if (/^รวม/.test(first)) target.sum = pair;
        else if (/^ส่วนลด\/ส่วนเพิ่ม/.test(first)) target.lump = pair;
        else if (/^คงเหลือ/.test(first)) target.net = pair;
        else c.unknownRows.push(joined);
        continue;
      }
      if (/^(ศูนย์\/อู่ซ่อม|รายการ|หมายเลขอะไหล่)/.test(first)) continue;
      c.unknownRows.push(joined);
      continue;
    }
    if (sec === "tot") {
      const label = cells.find((x) => x && num(x) === null) ?? "";
      if (nums.length >= 2 && label) c.totals[label.trim()] = { garage: nums[0], insurer: nums[1] };
      continue;
    }
    if (sec === "dates") {
      for (let i = 0; i < cells.length - 1; i += 2) if (cells[i]) c.dates[cells[i]] = cells[i + 1] ?? "";
      continue;
    }
    if (sec === "cm" || sec === "notes") {
      if (/^\d{1,2} \S+\.? ?\S* \d{4} \d{1,2}:\d{2}$/.test(cells[0] ?? "") && cells.length >= 3) {
        c.comments.push({ when: cells[0], by: cells[1], text: cells.slice(2).join(" ") });
        continue;
      }
      if (/^วันที่\/เวลา/.test(first)) continue;
      if (c.comments.length && cells.length === 1 && sec === "cm" && !/^(ค่าแรง|ค่าอะไหล่)$/.test(first) && !first.includes(" : ")) {
        // wrapped continuation of the previous comment
        c.comments[c.comments.length - 1].text += " " + first;
        continue;
      }
      sec = "notes";
      if (/^(ค่าแรง|ค่าอะไหล่|ค่าใช้จ่ายอื่น)/.test(first) && cells.length === 1 && !first.includes(":")) c.damageNotes.push(`[${first}]`);
      else c.damageNotes.push(joined);
    }
  }
  const h = c.header;
  c.eclaim = h["เลขที่ E-Claim"] ?? "";
  c.claimNo = h["เลขที่เคลม"] ?? "";
  c.notifyNo = h["เลขที่รับแจ้ง"] ?? "";
  c.policyNo = h["เลขกรมธรรม์"] ?? "";
  c.insurer = h["บริษัท/บ.ประกัน"] ?? "";
  c.insured = h["ผู้เอาประกัน"] ?? "";
  const plateRaw = h["ทะเบียน"] ?? "";
  const m = plateRaw.match(/^(\S+)\s+(.*)$/);
  c.plate = m ? m[1] : plateRaw;
  c.province = m ? m[2].trim() : "";
  c.brand = h["ยี่ห้อ"] ?? "";
  c.model = h["รุ่น"] ?? "";
  c.variant = h["แบบ"] ?? "";
  c.vin = h["หมายเลขตัวถัง"] ?? "";
  c.createdAt = h["วันที่สร้างเคลม"] ?? "";
  c.quotedAt = h["วันที่เสนอราคา"] ?? "";
  c.status = h["สถานะ"] ?? "";
  c.checks = validate(c);
  return c;
}

function validate(c: EmcsClaim): EmcsCheck[] {
  const out: EmcsCheck[] = [];
  const add = (label: string, side: EmcsCheck["side"], expected: number | undefined, got: number) => {
    if (expected === undefined) return;
    out.push({ label, side, expected: r2(expected), got: r2(got), ok: Math.abs(r2(expected) - r2(got)) <= 0.011 });
  };
  const sides: Array<["อู่" | "ประกัน", "garage" | "insurer", "quoted" | "approved"]> = [
    ["อู่", "garage", "quoted"],
    ["ประกัน", "insurer", "approved"],
  ];
  const tot = (k: RegExp) => Object.entries(c.totals).find(([key]) => k.test(key))?.[1];
  for (const [side, key, field] of sides) {
    const secs: Array<[string, EmcsSection, number]> = [
      ["ค่าแรง", c.laborSec, c.labor.reduce((s, x) => s + x[field], 0)],
      ["อะไหล่", c.partsSec, c.parts.reduce((s, x) => s + x[field], 0)],
      ["ค่าใช้จ่ายอื่น", c.otherSec, c.other.reduce((s, x) => s + x[field], 0)],
    ];
    let linesAll = 0;
    let netAll = 0;
    for (const [name, sec, lines] of secs) {
      linesAll += lines;
      if (sec.sum) add(`รวมรายการ${name}`, side, sec.sum[key], lines);
      else if (!sec.net && lines === 0) { /* empty section */ }
      const lump = sec.lump?.[key] ?? 0;
      const base = sec.sum?.[key] ?? lines;
      if (sec.net && sec.sum) add(`${name}หลังส่วนลด/เพิ่มเหมา`, side, sec.net[key], base + lump);
      if (sec.net && !sec.sum) {
        const implied = r2(sec.net[key] - lines);
        if (Math.abs(implied) > 0.011) c.implied.push({ section: name, side, amount: implied });
      }
      netAll += sec.net?.[key] ?? base + lump;
    }
    const overall = Object.entries(c.totals).find(([k]) => k.trim() === "รวม")?.[1]?.[key];
    add("รวมทุกรายการ (ก่อนส่วนลดเหมา)", side, overall, linesAll);
    const before = tot(/ก่อน\s*VAT/)?.[key];
    add("ยอดก่อน VAT", side, before, netAll);
    const vat = tot(/^VAT/)?.[key];
    if (before !== undefined) add("VAT 7%", side, vat, Math.round(before * 7) / 100);
    const grand = tot(/รวมทั้งสิ้น/)?.[key];
    if (before !== undefined && vat !== undefined) add("รวม VAT", side, grand, before + vat);
    const ded = tot(/ส่วนแรก/)?.[key] ?? 0;
    const net = tot(/ยอดสุทธิ/)?.[key];
    if (grand !== undefined) add("ยอดสุทธิ", side, net, /ไม่เรียกเก็บ/.test(Object.keys(c.totals).join()) ? grand : grand - ded);
  }
  return out;
}

export function parseEmcsClipboard(html: string, text: string): EmcsClaim | null {
  const tryOne = (rows: string[][], src: "html" | "text") => {
    if (!rows.length) return null;
    const parsed = parseEmcsRows(rows, src);
    return parsed.eclaim || parsed.claimNo || parsed.labor.length || parsed.parts.length ? parsed : null;
  };
  const fromHtml = html ? tryOne(rowsFromHtml(html), "html") : null;
  const fromText = text ? tryOne(rowsFromText(text), "text") : null;
  // Damage notes sit in read-only <textarea>s whose value is not serialised into
  // clipboard HTML; only the plain-text flavour carries them.
  if (fromHtml && fromText && !fromHtml.damageNotes.length) fromHtml.damageNotes = fromText.damageNotes;
  if (fromHtml && fromHtml.checks.every((x) => x.ok)) return fromHtml;
  if (fromText && (!fromHtml || fromText.checks.filter((x) => x.ok).length > fromHtml.checks.filter((x) => x.ok).length)) return fromText;
  return fromHtml ?? fromText;
}

export const normPlate = (s: string) => s.replace(/[\s\-.]/g, "").replace(/(กรุงเทพ|กทม).*$/, "").toUpperCase();

// ---------------------------------------------------------------------------
// Mapping parsed EMCS data onto the app's real claim / job fields.

/** "09/12/2567" (Buddhist year) → "2024-12-09". */
export function beDateToIso(s: string | undefined): string {
  const m = (s ?? "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return "";
  let y = Number(m[3]);
  if (y > 2400) y -= 543;
  return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

function lumpOf(sec: EmcsSection, lines: number, who: "garage" | "insurer"): number {
  if (sec.sum && sec.lump) return sec.lump[who];
  if (sec.net) return r2(sec.net[who] - lines);
  return sec.lump?.[who] ?? 0;
}

export function emcsClaimFields(c: EmcsClaim): Partial<InsuranceClaim> {
  const lines: ClaimLine[] = [
    ...c.labor.map((l, i): ClaimLine => ({
      id: `emcs-l${i + 1}`, kind: "labor", no: l.no, partNo: "", item: l.item, qty: 1, fullPrice: 0,
      quotedGrade: l.quotedLevel, quoted: l.quoted, approvedGrade: l.approvedLevel, approved: l.approved,
      discountPct: 0, supplier: "", round: l.round, status: l.status,
    })),
    ...c.parts.map((p, i): ClaimLine => ({
      id: `emcs-p${i + 1}`, kind: "part", no: p.no, partNo: p.partNo, item: p.item, qty: p.qty, fullPrice: p.fullPrice,
      quotedGrade: p.quotedType, quoted: p.quoted, approvedGrade: p.approvedType, approved: p.approved,
      discountPct: p.discountPct, supplier: p.supplier, round: p.round, status: p.status,
    })),
    ...c.other.map((o, i): ClaimLine => ({
      id: `emcs-o${i + 1}`, kind: "other", no: o.no, partNo: "", item: o.item, qty: 1, fullPrice: 0,
      quotedGrade: "", quoted: o.quoted, approvedGrade: "", approved: o.approved,
      discountPct: 0, supplier: "", round: o.round, status: o.status,
    })),
  ];
  const sums = (who: "quoted" | "approved") => ({
    labor: c.labor.reduce((s, x) => s + x[who], 0),
    parts: c.parts.reduce((s, x) => s + x[who], 0),
    other: c.other.reduce((s, x) => s + x[who], 0),
  });
  const q = sums("quoted");
  const a = sums("approved");
  const lumps = {
    garage: { labor: lumpOf(c.laborSec, q.labor, "garage"), parts: lumpOf(c.partsSec, q.parts, "garage"), other: lumpOf(c.otherSec, q.other, "garage") } as ClaimLumps,
    insurer: { labor: lumpOf(c.laborSec, a.labor, "insurer"), parts: lumpOf(c.partsSec, a.parts, "insurer"), other: lumpOf(c.otherSec, a.other, "insurer") } as ClaimLumps,
  };
  const t = (re: RegExp) => Object.entries(c.totals).find(([k]) => re.test(k.trim()));
  const printed = (who: "garage" | "insurer"): ClaimTotals => ({
    sum: t(/^รวม$/)?.[1][who] ?? NaN,
    beforeVat: t(/ก่อน\s*VAT/)?.[1][who] ?? NaN,
    vat: t(/^VAT/)?.[1][who] ?? NaN,
    total: t(/รวมทั้งสิ้น/)?.[1][who] ?? NaN,
    deductible: t(/ส่วนแรก/)?.[1][who] ?? 0,
    net: t(/ยอดสุทธิ/)?.[1][who] ?? NaN,
  });
  const dedKey = t(/ส่วนแรก/)?.[0] ?? "";
  const dateKey = (re: RegExp) => Object.entries(c.dates).find(([k]) => re.test(k))?.[1] ?? "";
  return {
    source: "emcs",
    claimNumber: c.claimNo,
    insuranceCompany: mapInsurerName(c.insurer),
    eclaimNo: c.eclaim,
    notifyNo: c.notifyNo,
    policyNo: c.policyNo,
    insuredName: c.insured,
    insurerBranch: c.header["สาขา"] ?? "",
    emcsStatus: c.status,
    emcsCreatedAt: c.createdAt,
    emcsQuotedAt: c.quotedAt,
    contactAt: beDateToIso(dateKey(/ติดต่อขอเข้าซ่อม/)),
    carInAt: beDateToIso(dateKey(/รับรถเข้าซ่อม/)),
    pickupAt: beDateToIso(dateKey(/นัดรับรถ/)),
    repairDays: Number(dateKey(/จำนวนวัน/)) || 0,
    deductible: { garage: printed("garage").deductible, insurer: printed("insurer").deductible },
    deductibleCollected: dedKey ? !/ไม่เรียกเก็บ/.test(dedKey) : false,
    lines,
    lumps,
    printedTotals: { garage: printed("garage"), insurer: printed("insurer") },
    comments: c.comments.map((m) => ({ at: m.when, by: m.by, text: m.text })),
    damageNotes: c.damageNotes.join("\n"),
    importedAt: new Date().toISOString(),
  };
}
