/** ใบสำคัญจ่าย: รายการ + ฟอร์มออกใบ + ลายเซ็น 3 ตำแหน่ง (ผู้จ่ายเงิน / ผู้รับเงิน / ผู้อนุมัติ) */
import { Link, useNavigate } from "@tanstack/react-router";
import { PenLine, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AcctCtx } from "@/components/acct/ctx";
import { SIGN_NOTE, SignatureCanvas } from "@/components/acct/signature-pad";
import { acctIssueVoucherFn, acctPurchasesFn, acctSignVoucherFn, acctVoidVoucherFn, acctVouchersFn } from "@/lib/acct/acct.functions";
import { errText, money, monthNow } from "@/lib/acct/client";
import { isValidTaxId, VOUCHER_METHOD_LABEL, VOUCHER_ROLE_LABEL, type Voucher, type VoucherMethod, type VoucherRole } from "@/lib/acct/types";
import { computeVoucher } from "@/lib/acct/voucher";
import { todayIso } from "@/lib/format";
import { bahtText } from "@/lib/print-docs";

type Row = { name: string; amount: string };

export function VouchersTab({ ctx, fromPurchase }: { ctx: AcctCtx; fromPurchase?: string }) {
  const navigate = useNavigate();
  const [period, setPeriod] = useState(monthNow());
  const [list, setList] = useState<Voucher[]>([]);
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState(todayIso());
  const [payee, setPayee] = useState({ name: "", address: "", taxId: "" });
  const [rows, setRows] = useState<Row[]>([{ name: "", amount: "" }]);
  const [vat, setVat] = useState("");
  const [method, setMethod] = useState<VoucherMethod>("cash");
  const [reference, setReference] = useState("");
  const [withWht, setWithWht] = useState(false);
  const [whtRate, setWhtRate] = useState(String(ctx.settings.whtDefaultRate || 3));
  const [note, setNote] = useState("");
  const [purchaseId, setPurchaseId] = useState("");

  const load = useCallback(() => {
    acctVouchersFn({ data: { period: period || undefined } }).then(setList).catch((e) => toast.error(errText(e)));
  }, [period]);
  useEffect(load, [load]);

  // ผูกรายการภาษีซื้อ: เติมผู้รับเงิน/รายการ/VAT จากรายการนั้น
  useEffect(() => {
    if (!fromPurchase) return;
    acctPurchasesFn({ data: {} })
      .then((all) => {
        const p = all.find((x) => x.purchaseId === fromPurchase);
        if (!p || p.voidedAt) return toast.error("ไม่พบรายการภาษีซื้อ");
        setPurchaseId(p.purchaseId);
        setPayee({ name: p.supplierName, address: "", taxId: p.supplierTaxId });
        setRows([{ name: `ชำระค่าสินค้า/บริการ ตามใบกำกับภาษีซื้อเลขที่ ${p.invoiceNo}${p.description ? ` (${p.description})` : ""}`, amount: String(p.total) }]);
        setVat(String(p.vat));
      })
      .catch((e) => toast.error(errText(e)));
  }, [fromPurchase]);

  const amounts = rows.map((r) => Number(r.amount) || 0);
  const calc = computeVoucher(amounts, { vat: Number(vat) || 0, withWht, whtRate: Number(whtRate) || 0 });
  const taxBad = payee.taxId.trim() !== "" && !isValidTaxId(payee.taxId);
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function submit() {
    const lines = rows.filter((r) => r.name.trim() && Number(r.amount) > 0).map((r) => ({ name: r.name.trim(), amount: Number(r.amount) }));
    if (!payee.name.trim()) return toast.error("ใส่ชื่อผู้รับเงิน");
    if (!lines.length) return toast.error("ใส่รายการอย่างน้อย 1 รายการ (คำอธิบาย + จำนวนเงิน)");
    if (taxBad) return toast.error("เลขประจำตัวผู้เสียภาษีผู้รับเงินไม่ถูกต้อง");
    setBusy(true);
    try {
      const v = await acctIssueVoucherFn({
        data: { issueDate: date, payee, lines, vat: Number(vat) || 0, method, reference, withWht, whtRate: withWht ? Number(whtRate) || 0 : undefined, note, purchaseId: purchaseId || undefined },
      });
      toast.success(`ออก ${v.docNo} แล้ว`);
      void navigate({ to: "/print/voucher/$voucherId", params: { voucherId: v.voucherId } });
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function voidRow(v: Voucher) {
    const reason = window.prompt(`เหตุผลที่ยกเลิก ${v.docNo} (เลขนี้จะไม่ถูกใช้ซ้ำ)`);
    if (!reason?.trim()) return;
    try {
      await acctVoidVoucherFn({ data: { voucherId: v.voucherId, reason: reason.trim() } });
      toast.success(`ยกเลิก ${v.docNo} แล้ว`);
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  }

  return (
    <div className="grid gap-3" data-testid="vouchers-tab">
      {ctx.settings.canIssue ? (
        <Card className="grid gap-3 p-4 md:grid-cols-4" data-testid="voucher-form">
          <h2 className="font-semibold md:col-span-4">ออกใบสำคัญจ่าย <span className="text-xs font-normal text-muted">(เงินที่อู่จ่ายออก เช่น ค่าใช้จ่าย ซื้อของ จ่ายคนที่ไม่ออกใบเสร็จ)</span></h2>
          {purchaseId ? <p className="text-sm md:col-span-4" data-testid="vch-purchase-link">ผูกกับรายการภาษีซื้อ (เติมข้อมูลจากรายการนั้นให้แล้ว แก้ได้)</p> : null}
          <Field label="วันที่"><Input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} data-testid="vch-date" /></Field>
          <Field label="ชื่อผู้รับเงิน"><Input value={payee.name} onChange={(e) => setPayee({ ...payee, name: e.target.value })} data-testid="vch-payee" /></Field>
          <Field label="เลขผู้เสียภาษีผู้รับเงิน (ถ้ามี)" hint={taxBad ? <span className="text-danger">เลขไม่ถูกต้อง</span> : "13 หลัก (ไม่บังคับ)"}>
            <Input value={payee.taxId} inputMode="numeric" onChange={(e) => setPayee({ ...payee, taxId: e.target.value })} data-testid="vch-taxid" />
          </Field>
          <Field label="ที่อยู่ผู้รับเงิน"><Input value={payee.address} onChange={(e) => setPayee({ ...payee, address: e.target.value })} data-testid="vch-address" /></Field>
          <div className="grid gap-2 md:col-span-4">
            <b className="text-sm">รายการ</b>
            {rows.map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_9rem_2.5rem] gap-2" data-testid="vch-line">
                <Input value={r.name} placeholder="คำอธิบายรายการ" onChange={(e) => set(i, { name: e.target.value })} data-testid="vch-line-name" />
                <Input value={r.amount} inputMode="decimal" placeholder="จำนวนเงิน" onChange={(e) => set(i, { amount: e.target.value })} data-testid="vch-line-amount" />
                <Button type="button" size="icon-sm" variant="ghost" aria-label="ลบ" disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
              </div>
            ))}
            <Button type="button" size="sm" variant="ghost" className="justify-self-start" onClick={() => setRows([...rows, { name: "", amount: "" }])} data-testid="vch-add-line"><Plus className="size-4" /> เพิ่มรายการ</Button>
          </div>
          <Field label="VAT ที่รวมอยู่ในยอด (ถ้ามี)" hint="ใช้คิดฐานหัก ณ ที่จ่าย = ยอดรวม − VAT"><Input value={vat} inputMode="decimal" onChange={(e) => setVat(e.target.value)} data-testid="vch-vat" /></Field>
          <Field label="จ่ายโดย">
            <NativeSelect value={method} onChange={(e) => setMethod(e.target.value as VoucherMethod)} data-testid="vch-method">
              {(Object.keys(VOUCHER_METHOD_LABEL) as VoucherMethod[]).map((m) => <option key={m} value={m}>{VOUCHER_METHOD_LABEL[m]}</option>)}
            </NativeSelect>
          </Field>
          <Field label={method === "cheque" ? "เลขที่เช็ค / ธนาคาร" : method === "transfer" ? "อ้างอิงการโอน (ธนาคาร/เลขอ้างอิง)" : "อ้างอิง (ถ้ามี)"}><Input value={reference} onChange={(e) => setReference(e.target.value)} data-testid="vch-ref" /></Field>
          <div className="grid gap-1">
            <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={withWht} onChange={(e) => setWithWht(e.target.checked)} data-testid="vch-wht" /> หัก ณ ที่จ่าย</label>
            {withWht ? <Input value={whtRate} inputMode="decimal" onChange={(e) => setWhtRate(e.target.value)} aria-label="อัตราหัก ณ ที่จ่าย (%)" data-testid="vch-wht-rate" /> : null}
          </div>
          <Field label="หมายเหตุ" className="md:col-span-4"><Textarea value={note} rows={2} onChange={(e) => setNote(e.target.value)} data-testid="vch-note" /></Field>
          <div className="flex flex-wrap items-center gap-4 rounded-lg bg-surface-2 p-3 text-sm md:col-span-4" data-testid="vch-totals">
            <span>ยอดรวม <b>{money(calc.total)}</b></span>
            {withWht ? <span>หัก ณ ที่จ่าย {calc.whtRate}% ของ {money(calc.whtBase)} = <b>{money(calc.whtAmount)}</b></span> : null}
            <span>จ่ายสุทธิ <b data-testid="vch-net">{money(calc.netPaid)}</b> บาท</span>
            <span className="text-muted">({bahtText(calc.netPaid)})</span>
            <Button type="button" className="ml-auto" disabled={busy || taxBad} onClick={() => void submit()} data-testid="vch-submit">ออกใบสำคัญจ่าย</Button>
          </div>
        </Card>
      ) : null}
      <Card className="grid gap-2 overflow-x-auto p-4">
        <div className="flex items-end gap-2">
          <h2 className="font-semibold">ใบสำคัญจ่ายของงวด</h2>
          <Input type="month" className="ml-auto w-44" value={period} onChange={(e) => setPeriod(e.target.value)} data-testid="vch-period" />
        </div>
        <table className="w-full min-w-[820px] text-sm" data-testid="vouchers-table">
          <thead className="text-left text-muted">
            <tr><th>วันที่</th><th>เลขที่</th><th>ผู้รับเงิน</th><th>จ่ายโดย</th><th className="text-right">ยอดรวม</th><th className="text-right">หัก ณ ที่จ่าย</th><th className="text-right">จ่ายสุทธิ</th><th>สถานะ</th><th /></tr>
          </thead>
          <tbody>
            {list.map((v) => (
              <tr key={v.voucherId} className="border-t border-border align-top" data-testid="voucher-row" data-docno={v.docNo}>
                <td className="whitespace-nowrap">{v.issueDate}</td>
                <td className="font-mono"><Link to="/print/voucher/$voucherId" params={{ voucherId: v.voucherId }} className="text-accent underline">{v.docNo}</Link></td>
                <td>{v.payee.name}</td>
                <td>{VOUCHER_METHOD_LABEL[v.method]}{v.reference ? ` · ${v.reference}` : ""}</td>
                <td className="text-right">{money(v.total)}</td>
                <td className="text-right">{v.whtAmount ? money(v.whtAmount) : "—"}</td>
                <td className="text-right">{money(v.netPaid)}</td>
                <td>
                  {v.status === "cancelled" ? <span className="text-danger" data-testid="vch-cancelled">ยกเลิก — {v.voidReason}</span> : `ออกแล้ว · เซ็น ${v.signedRoles.length}/3`}
                </td>
                <td className="whitespace-nowrap text-right">
                  {ctx.settings.canIssue && v.status === "issued" ? <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => void voidRow(v)} data-testid="vch-void">ยกเลิก</Button> : null}
                </td>
              </tr>
            ))}
            {!list.length ? <tr><td colSpan={9} className="p-4 text-center text-muted">ไม่มีใบสำคัญจ่ายในงวดนี้</td></tr> : null}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

/** เซ็นใบสำคัญจ่าย: ใช้กรอบลายเซ็นเดิม (SignatureCanvas) — ตำแหน่งกำหนดจากปุ่มที่กด */
export function VoucherSignDialog({ voucherId, role, open, onOpenChange, onSigned }: { voucherId: string; role: VoucherRole; open: boolean; onOpenChange: (v: boolean) => void; onSigned?: () => void }) {
  const [name, setName] = useState("");
  const [png, setPng] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setName("");
      setPng(null);
    }
  }, [open, role]);

  async function save() {
    // ลายเซ็นไม่บังคับ ; พิมพ์ชื่ออย่างเดียวได้โดยไม่ต้องวาด ; ถ้าวาด ยังต้องใส่ชื่อเหมือนเดิม
    if (!png && !name.trim()) return toast.error("วาดลายเซ็นหรือพิมพ์ชื่อผู้เซ็น");
    if (!name.trim()) return toast.error("ใส่ชื่อผู้เซ็น");
    if (png && png.length > 400_000) return toast.error("รูปลายเซ็นใหญ่เกิน — กดล้างแล้วเซ็นใหม่");
    setBusy(true);
    try {
      await acctSignVoucherFn({ data: { voucherId, signerRole: role, signerName: name.trim(), imageData: png ?? "" } });
      toast.success("บันทึกลายเซ็นแล้ว");
      onOpenChange(false);
      onSigned?.();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <div className="grid gap-3" data-testid="vsign-dialog">
          <h2 className="font-display text-lg font-semibold">เซ็นใบสำคัญจ่าย — {VOUCHER_ROLE_LABEL[role]}</h2>
          <Field label={`ชื่อ${VOUCHER_ROLE_LABEL[role]}`}>
            <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="vsign-name" />
          </Field>
          <SignatureCanvas onChange={setPng} />
          <p className="text-xs text-muted">{SIGN_NOTE}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>ยกเลิก</Button>
            <Button type="button" disabled={busy || (!png && !name.trim())} onClick={() => void save()} data-testid="vsign-save"><PenLine className="size-4" /> บันทึกลายเซ็น</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
