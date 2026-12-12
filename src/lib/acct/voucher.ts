/** คำนวณใบสำคัญจ่ายฝั่งหน้าจอ (ตรงกับ app_acct_issue_voucher ในฐานข้อมูล ซึ่งเป็นตัวตัดสินจริง) — ไม่มี import ภายนอก ทดสอบด้วย node --test ได้ */
export type VoucherCalc = { total: number; vat: number; whtBase: number; whtRate: number; whtAmount: number; netPaid: number };

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * ยอดรวม = ผลรวมรายการ (ปัด 2 ตำแหน่งทีละบรรทัด) ; vat = VAT ที่รวมอยู่ในยอดรวม (ถ้ามี)
 * หัก ณ ที่จ่าย = (ยอดรวม − VAT) × อัตรา ; จ่ายสุทธิ = ยอดรวม − หัก ณ ที่จ่าย
 */
export function computeVoucher(amounts: number[], opts: { vat?: number; withWht?: boolean; whtRate?: number } = {}): VoucherCalc {
  const total = r2(amounts.reduce((a, x) => a + r2(Number(x) || 0), 0));
  const vat = r2(Math.max(0, opts.vat ?? 0));
  const whtRate = opts.withWht ? (opts.whtRate ?? 3) : 0;
  const whtBase = opts.withWht ? r2(total - vat) : 0;
  const whtAmount = opts.withWht ? r2((whtBase * whtRate) / 100) : 0;
  return { total, vat, whtBase, whtRate, whtAmount, netPaid: r2(total - whtAmount) };
}
