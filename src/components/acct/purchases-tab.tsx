import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import type { AcctCtx } from "@/components/acct/ctx";
import { acctAddPurchaseFn, acctPurchasesFn, acctVoidPurchaseFn } from "@/lib/acct/acct.functions";
import { errText, money, monthNow } from "@/lib/acct/client";
import { isValidTaxId, type Purchase } from "@/lib/acct/types";
import { isLateClaim, isLateEntry } from "@/lib/acct/reports";
import { round2 } from "@/lib/acct/vat";
import { todayIso } from "@/lib/format";

export function PurchasesTab({ ctx, onVoucher }: { ctx: AcctCtx; onVoucher?: (purchaseId: string) => void }) {
  const [period, setPeriod] = useState(monthNow());
  const [rows, setRows] = useState<Purchase[]>([]);
  const [f, setF] = useState({ supplierName: "", supplierTaxId: "", supplierBranch: "สำนักงานใหญ่", invoiceNo: "", invoiceDate: todayIso(), claimPeriod: "", description: "", base: "", vat: "" });
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    acctPurchasesFn({ data: { period } }).then(setRows).catch((e) => toast.error(errText(e)));
  }, [period]);
  useEffect(load, [load]);

  if (!ctx.settings.vatRegistered) return <Card className="p-4 text-sm text-muted">อู่ไม่ได้จด VAT — ไม่มีภาษีซื้อให้ขอคืน</Card>;
  const autoVat = round2((Number(f.base) || 0) * ctx.settings.vatRate / 100);
  const taxBad = f.supplierTaxId.trim() !== "" && !isValidTaxId(f.supplierTaxId);
  const lateEntry = isLateEntry(f.invoiceDate, f.claimPeriod);

  async function add() {
    setBusy(true);
    try {
      const saved = await acctAddPurchaseFn({ data: { ...f, claimPeriod: f.claimPeriod || undefined, base: Number(f.base) || 0, vat: f.vat === "" ? autoVat : Number(f.vat) } });
      toast.success("บันทึกใบกำกับภาษีซื้อแล้ว");
      if (saved?.lateClaim || lateEntry) toast.warning("เตือน: งวดที่ขอใช้ภาษีซื้อเกิน 6 เดือนนับจากเดือนของใบกำกับภาษี — บันทึกแล้ว แต่ควรให้ผู้ทำบัญชีตรวจสิทธิ์");
      setF({ ...f, invoiceNo: "", description: "", base: "", vat: "" });
      load();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function voidRow(p: Purchase) {
    const reason = window.prompt("เหตุผลที่ยกเลิกรายการภาษีซื้อนี้");
    if (!reason?.trim()) return;
    try {
      await acctVoidPurchaseFn({ data: { purchaseId: p.purchaseId, reason: reason.trim() } });
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  }

  return (
    <div className="grid gap-3">
      {ctx.settings.canIssue ? (
        <Card className="grid gap-3 p-4 md:grid-cols-4" data-testid="purchase-form">
          <h2 className="font-semibold md:col-span-4">บันทึกใบกำกับภาษีซื้อ</h2>
          <Field label="ผู้ขาย"><Input value={f.supplierName} onChange={(e) => setF({ ...f, supplierName: e.target.value })} data-testid="pur-supplier" /></Field>
          <Field label="เลขผู้เสียภาษีผู้ขาย" hint={taxBad ? <span className="text-danger">เลขไม่ถูกต้อง</span> : undefined}><Input value={f.supplierTaxId} onChange={(e) => setF({ ...f, supplierTaxId: e.target.value })} data-testid="pur-tax" /></Field>
          <Field label="สาขาผู้ขาย"><Input value={f.supplierBranch} onChange={(e) => setF({ ...f, supplierBranch: e.target.value })} /></Field>
          <Field label="เลขที่ใบกำกับ"><Input value={f.invoiceNo} onChange={(e) => setF({ ...f, invoiceNo: e.target.value })} data-testid="pur-no" /></Field>
          <Field label="วันที่ใบกำกับ"><Input type="date" value={f.invoiceDate} onChange={(e) => setF({ ...f, invoiceDate: e.target.value })} data-testid="pur-date" /></Field>
          <Field label="ใช้ในงวด" hint="ว่าง = เดือนของใบกำกับ"><Input type="month" value={f.claimPeriod} onChange={(e) => setF({ ...f, claimPeriod: e.target.value })} data-testid="pur-claim" /></Field>
          {lateEntry ? (
            <p className="text-sm text-danger md:col-span-4" data-testid="pur-late-warning">⚠ เตือน: ใบกำกับภาษีซื้อเดือน {f.invoiceDate.slice(0, 7)} เกิน 6 เดือนแล้ว (นับถึงเดือนนี้ หรือถึงงวดที่ขอใช้ {f.claimPeriod || f.invoiceDate.slice(0, 7)}) — บันทึกได้ แต่ปกติขอใช้ภาษีซื้อได้ภายใน 6 เดือน ให้ผู้ทำบัญชีตรวจ</p>
          ) : null}
          <Field label="มูลค่าก่อน VAT"><Input value={f.base} inputMode="decimal" onChange={(e) => setF({ ...f, base: e.target.value })} data-testid="pur-base" /></Field>
          <Field label="VAT" hint={`ว่าง = ${money(autoVat)}`}><Input value={f.vat} inputMode="decimal" onChange={(e) => setF({ ...f, vat: e.target.value })} /></Field>
          <Field label="รายละเอียด" className="md:col-span-3"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <Button type="button" className="self-end" disabled={busy || taxBad} onClick={() => void add()} data-testid="pur-add">บันทึก</Button>
        </Card>
      ) : null}
      <Card className="grid gap-2 overflow-x-auto p-4">
        <div className="flex items-end gap-2">
          <h2 className="font-semibold">ภาษีซื้อของงวด</h2>
          <Input type="month" className="ml-auto w-44" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </div>
        <table className="w-full min-w-[760px] text-sm" data-testid="purchases-table">
          <thead className="text-left text-muted"><tr><th>วันที่</th><th>เลขที่</th><th>ผู้ขาย</th><th>เลขผู้เสียภาษี</th><th className="text-right">ก่อน VAT</th><th className="text-right">VAT</th><th className="text-right">รวม</th><th /></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.purchaseId} className={p.voidedAt ? "border-t border-border text-muted line-through" : "border-t border-border"}>
                <td>{p.invoiceDate}</td><td>{p.invoiceNo}{isLateClaim(p) ? <span className="ml-1 text-danger" data-testid="pur-late-flag">⚠ เกิน 6 เดือน</span> : null}</td><td>{p.supplierName}</td><td>{p.supplierTaxId}</td>
                <td className="text-right">{money(p.base)}</td><td className="text-right">{money(p.vat)}</td><td className="text-right">{money(p.total)}</td>
                <td className="whitespace-nowrap">
                  {p.voucherNo ? <span className="mr-1 text-xs text-muted" data-testid="pur-voucher-no">ใบสำคัญจ่าย {p.voucherNo}</span> : null}
                  {ctx.settings.canIssue && !p.voidedAt && !p.voucherNo && onVoucher ? <Button type="button" size="sm" variant="ghost" onClick={() => onVoucher(p.purchaseId)} data-testid="pur-voucher">ออกใบสำคัญจ่าย</Button> : null}
                  {ctx.settings.canIssue && !p.voidedAt ? <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => void voidRow(p)}>ยกเลิก</Button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
