import type { ClaimLumps, ClaimTotals, InsuranceClaim } from "./types";

const cents = (n: number) => Math.round((Number(n) || 0) * 100);
const baht = (c: number) => c / 100;

/**
 * The app's own claim totals per side, computed from the claim's line items,
 * lump-sum adjustments (printed or derived), and deductible. All math in satang.
 */
export function claimTotals(claim: Pick<InsuranceClaim, "lines" | "lumps" | "deductible" | "deductibleCollected">): {
  garage: ClaimTotals;
  insurer: ClaimTotals;
} {
  const side = (who: "garage" | "insurer"): ClaimTotals => {
    const field = who === "garage" ? "quoted" : "approved";
    const sum = (claim.lines ?? []).reduce((s, l) => s + cents(l[field]), 0);
    const lumps: ClaimLumps = claim.lumps?.[who] ?? { labor: 0, parts: 0, other: 0 };
    const before = sum + cents(lumps.labor) + cents(lumps.parts) + cents(lumps.other);
    const vat = Math.round((before * 7) / 100);
    const total = before + vat;
    const deductible = cents(claim.deductible?.[who] ?? 0);
    const net = claim.deductibleCollected ? total - deductible : total;
    return { sum: baht(sum), beforeVat: baht(before), vat: baht(vat), total: baht(total), deductible: baht(deductible), net: baht(net) };
  };
  return { garage: side("garage"), insurer: side("insurer") };
}

export const TOTAL_ROWS: Array<[keyof ClaimTotals, string]> = [
  ["sum", "รวม"],
  ["beforeVat", "ราคารวม (ก่อน VAT)"],
  ["vat", "VAT 7%"],
  ["total", "รวมทั้งสิ้น (รวม VAT)"],
  ["deductible", "ค่าเสียหายส่วนแรก"],
  ["net", "ยอดสุทธิ"],
];
