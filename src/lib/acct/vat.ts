/**
 * ยอดเอกสารและภาษีหัก ณ ที่จ่าย — ต้องให้ผลตรงกับ _acct_totals / app_acct_record_payment ในฐานข้อมูล
 * (เซิร์ฟเวอร์คำนวณจริง ; ไฟล์นี้ใช้แสดงตัวอย่างก่อนกดออกเอกสาร) คำนวณเป็นสตางค์ (จำนวนเต็ม) ปัดครึ่งขึ้น
 */
import type { DocLine, LineKind } from "./types.ts";

/** ปัด 2 ตำแหน่งแบบครึ่งขึ้น (ทนต่อเศษทศนิยมของ float เช่น 1.005) */
export function round2(n: number): number {
  const x = Number(n) || 0;
  const sign = x < 0 ? -1 : 1;
  const v = Math.abs(x);
  return (sign * Math.round(Number((v * 100).toPrecision(15)))) / 100;
}

const toSatang = (n: number) => Math.round(round2(n) * 100);

export type Totals = {
  lines: Array<DocLine & { amount: number }>;
  sumLabor: number;
  sumParts: number;
  sumOther: number;
  discount: number;
  base: number;
  vat: number;
  total: number;
};

export function computeTotals(
  lines: DocLine[],
  opts: { discount?: number; vatRegistered: boolean; vatRate: number; pricesIncludeVat: boolean },
): Totals {
  const sums: Record<LineKind, number> = { labor: 0, part: 0, other: 0 };
  const out = lines.map((l) => {
    const kind: LineKind = l.kind === "labor" || l.kind === "part" ? l.kind : "other";
    const qty = Number(l.qty) || 0;
    const amount = round2(qty * (Number(l.unitPrice) || 0));
    sums[kind] += toSatang(amount);
    return { ...l, kind, amount };
  });
  const gross = sums.labor + sums.part + sums.other;
  const disc = toSatang(opts.discount ?? 0);
  let base: number;
  let vat: number;
  let total: number;
  if (!opts.vatRegistered) {
    base = gross - disc;
    vat = 0;
    total = base;
  } else if (opts.pricesIncludeVat) {
    total = gross - disc;
    base = Math.round(Number(((total * 100) / (100 + opts.vatRate)).toPrecision(15)));
    vat = total - base;
  } else {
    base = gross - disc;
    vat = Math.round(Number(((base * opts.vatRate) / 100).toPrecision(15)));
    total = base + vat;
  }
  return {
    lines: out,
    sumLabor: sums.labor / 100,
    sumParts: sums.part / 100,
    sumOther: sums.other / 100,
    discount: disc / 100,
    base: base / 100,
    vat: vat / 100,
    total: total / 100,
  };
}

/**
 * ภาษีหัก ณ ที่จ่าย: อัตรา × ฐานก่อน VAT ของยอดที่ชำระ (ไม่ใช่ยอดรวม VAT)
 * ฐาน = ยอดที่ชำระ × (มูลค่าก่อน VAT ของเอกสาร / ยอดรวมเอกสาร) ; อู่ไม่จด VAT ฐาน = ยอดที่ชำระ
 * ค่าเริ่มต้น 3% (เจ้าของอู่กำหนด 11 ธ.ค. 2569) แก้ได้ทีละรายการ
 */
export function whtFor(settleAmount: number, docBase: number, docTotal: number, rate = 3): { base: number; wht: number; cash: number } {
  const settle = round2(settleAmount);
  const ratio = docTotal > 0 ? docBase / docTotal : 1;
  const base = round2(settle * ratio);
  const wht = round2((base * rate) / 100);
  return { base, wht, cash: round2(settle - wht) };
}
