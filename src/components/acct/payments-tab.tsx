import { Link } from "@tanstack/react-router";
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import type { AcctCtx } from "@/components/acct/ctx";
import { acctApplyDepositFn, acctDocumentFn, acctPaymentsFn, acctReceivablesFn, acctRecordPaymentFn, acctVoidPaymentFn } from "@/lib/acct/acct.functions";
import { errText, money, monthNow } from "@/lib/acct/client";
import { promptPayPayload } from "@/lib/acct/promptpay";
import { AGING_BUCKETS, AGING_LABEL, agingSummary, type AgingRow } from "@/lib/acct/reports";
import { PARTY_KIND_LABEL, PAY_METHOD_LABEL, WHT_PRESETS, type AcctDocDetail, type AcctPayment, type PartyKind, type PayMethod, type Receivable } from "@/lib/acct/types";
import { whtFor } from "@/lib/acct/vat";
import { todayIso } from "@/lib/format";
import { useGarage } from "@/lib/store";

export function PaymentsTab({ ctx }: { ctx: AcctCtx }) {
  const [recv, setRecv] = useState<Receivable[]>([]);
  const [payments, setPayments] = useState<AcctPayment[]>([]);
  const [deposits, setDeposits] = useState<AcctPayment[]>([]);
  const [period, setPeriod] = useState(monthNow());
  const [payDoc, setPayDoc] = useState<string | null>(null);
  const [depositOpen, setDepositOpen] = useState(false);
  const load = useCallback(() => {
    acctReceivablesFn({ data: {} }).then(setRecv).catch((e) => toast.error(errText(e)));
    acctPaymentsFn({ data: { period } }).then(setPayments).catch(() => undefined);
    acctPaymentsFn({ data: { unappliedDeposits: true } }).then(setDeposits).catch(() => undefined);
  }, [period]);
  useEffect(load, [load]);
  const aging = useMemo(() => agingSummary(recv), [recv]);
  const canIssue = ctx.settings.canIssue;

  async function voidPayment(p: AcctPayment) {
    const reason = window.prompt("เหตุผลที่ยกเลิกรายการรับเงินนี้");
    if (!reason?.trim()) return;
    try {
      await acctVoidPaymentFn({ data: { paymentId: p.paymentId, reason: reason.trim() } });
      toast.success("ยกเลิกรายการแล้ว");
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  }
  async function applyDeposit(p: AcctPayment, docId: string) {
    try {
      await acctApplyDepositFn({ data: { paymentId: p.paymentId, docId } });
      toast.success("ตัดมัดจำเข้าเอกสารแล้ว");
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  }

  return (
    <div className="grid gap-3">
      <AgingTable title="ลูกหนี้บริษัทประกัน" rows={aging.insurers} totals={aging.totals.insurers} onPay={canIssue ? setPayDoc : undefined} testId="aging-insurers" />
      <AgingTable title="ลูกหนี้ลูกค้าทั่วไป" rows={aging.customers} totals={aging.totals.customers} onPay={canIssue ? setPayDoc : undefined} testId="aging-customers" />

      <Card className="grid gap-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">เงินมัดจำที่ยังไม่ตัดเข้าเอกสาร</h2>
          {canIssue ? <Button type="button" size="sm" variant="secondary" className="ml-auto" onClick={() => setDepositOpen(true)} data-testid="deposit-new">รับเงินมัดจำ</Button> : null}
        </div>
        {deposits.length === 0 ? <p className="text-sm text-muted">ไม่มี</p> : null}
        {deposits.map((p) => (
          <div key={p.paymentId} className="flex flex-wrap items-center gap-2 text-sm">
            <span data-testid="deposit-row" data-payment={p.paymentId}>
              {p.paidOn} · {p.payerName || "—"} · {PAY_METHOD_LABEL[p.method]} {money(p.settleAmount)}{" "}
              {p.depositTaxInvoice ? (
                p.depositTaxDocId ? (
                  <>· ออกใบกำกับภาษีค่ามัดจำแล้ว <Link to="/print/acct/$docId" params={{ docId: p.depositTaxDocId }} className="text-accent underline" data-testid="deposit-tax-doc">{p.depositTaxDocNo}</Link></>
                ) : (
                  <>· เลือกออกใบกำกับภาษีตอนรับมัดจำ{" "}
                    {canIssue && ctx.settings.vatRegistered ? (
                      <Link to="/billing" search={{ tab: "issue", type: "tax_invoice", deposit: p.paymentId }} className="text-accent underline" data-testid="deposit-tax-issue">ออกใบกำกับภาษีค่ามัดจำ</Link>
                    ) : null}
                  </>
                )
              ) : "· ออกใบกำกับภาษีตอนใบสุดท้าย (ยอดเต็ม)"}
            </span>
            {canIssue && recv.length ? (
              <NativeSelect className="ml-auto max-w-xs" value="" onChange={(e) => e.target.value && void applyDeposit(p, e.target.value)}>
                <option value="">ตัดเข้าเอกสาร…</option>
                {recv.map((r) => <option key={r.docId} value={r.docId}>{r.docNo} · {r.buyerName} · ค้าง {money(r.outstanding)}</option>)}
              </NativeSelect>
            ) : null}
          </div>
        ))}
      </Card>

      <Card className="grid gap-2 overflow-x-auto p-4">
        <div className="flex flex-wrap items-end gap-2">
          <h2 className="font-semibold">รายการรับเงิน</h2>
          <Input type="month" className="ml-auto w-44" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </div>
        <table className="w-full min-w-[820px] text-sm" data-testid="payments-table">
          <thead className="text-left text-muted">
            <tr><th>วันที่</th><th>เอกสาร</th><th>ผู้จ่าย</th><th>วิธี</th><th className="text-right">ตัดหนี้</th><th className="text-right">รับจริง</th><th className="text-right">หัก ณ ที่จ่าย</th><th>50 ทวิ</th><th /></tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.paymentId} className={p.voidedAt ? "border-t border-border text-muted line-through" : "border-t border-border"}>
                <td>{p.paidOn}</td><td>{p.docNo ?? (p.kind === "deposit" ? "มัดจำ" : "")}</td><td>{p.payerName}</td><td>{PAY_METHOD_LABEL[p.method]}</td>
                <td className="text-right">{money(p.settleAmount)}</td><td className="text-right">{money(p.amount)}</td>
                <td className="text-right">{p.whtAmount ? `${money(p.whtAmount)} (${p.whtRate}% ของ ${money(p.whtBase)})` : "—"}</td><td>{p.whtCertNo}</td>
                <td>{canIssue && !p.voidedAt ? <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => void voidPayment(p)}>ยกเลิก</Button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {payDoc ? <PaymentDialog ctx={ctx} docId={payDoc} onClose={() => setPayDoc(null)} onSaved={load} /> : null}
      <DepositDialog ctx={ctx} open={depositOpen} onOpenChange={setDepositOpen} onSaved={load} />
    </div>
  );
}

function AgingTable({ title, rows, totals, onPay, testId }: { title: string; rows: AgingRow[]; totals: Record<string, number>; onPay?: (docId: string) => void; testId: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Card className="overflow-x-auto p-4" data-testid={testId}>
      <h2 className="mb-2 font-semibold">{title}</h2>
      <table className="w-full min-w-[720px] text-sm">
        <thead className="text-left text-muted">
          <tr><th>ชื่อ</th>{AGING_BUCKETS.map((b) => <th key={b} className="text-right">{AGING_LABEL[b]}</th>)}<th className="text-right">รวม</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => [
            <tr key={r.key} className="cursor-pointer border-t border-border" onClick={() => setOpen(open === r.key ? null : r.key)}>
              <td>{r.name} <span className="text-xs text-muted">({r.docs.length} ใบ)</span></td>
              {AGING_BUCKETS.map((b) => <td key={b} className="text-right">{r.buckets[b] ? money(r.buckets[b]) : ""}</td>)}
              <td className="text-right font-semibold">{money(r.total)}</td>
            </tr>,
            open === r.key
              ? r.docs.map((d) => (
                  <tr key={d.docId} className="bg-surface-2/50 text-xs" data-testid="recv-row" data-docno={d.docNo}>
                    <td colSpan={2}><Link to="/print/acct/$docId" params={{ docId: d.docId }} className="text-accent underline">{d.docNo}</Link> · {d.issueDate} · {d.plate} · {d.days} วัน</td>
                    <td colSpan={2} className="text-right">ยอด {money(d.total + d.debited - d.credited)} · รับแล้ว {money(d.settled)}</td>
                    <td className="text-right">ค้าง {money(d.outstanding)}</td>
                    <td colSpan={2} className="text-right">{onPay ? <Button type="button" size="sm" onClick={() => onPay(d.docId)} data-testid="recv-pay">รับชำระ</Button> : null}</td>
                  </tr>
                ))
              : null,
          ])}
          {!rows.length ? <tr><td colSpan={6} className="text-muted">ไม่มียอดค้าง</td></tr> : null}
        </tbody>
        <tfoot>
          <tr className="border-t border-border font-semibold"><td>รวม</td>{AGING_BUCKETS.map((b) => <td key={b} className="text-right">{money(totals[b])}</td>)}<td className="text-right">{money(totals.all)}</td></tr>
        </tfoot>
      </table>
    </Card>
  );
}

const METHODS = Object.keys(PAY_METHOD_LABEL) as PayMethod[];

function PromptPayQr({ id, amount }: { id: string; amount: number }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    try {
      QRCode.toDataURL(promptPayPayload(id, amount), { margin: 1, width: 220 }).then(setSrc).catch(() => setSrc(""));
    } catch {
      setSrc("");
    }
  }, [id, amount]);
  if (!src) return <p className="text-sm text-danger">สร้าง QR ไม่ได้ — ตรวจเลขพร้อมเพย์ในตั้งค่า</p>;
  return (
    <div className="flex items-center gap-3 rounded-lg bg-white p-2" data-testid="pay-qr">
      <img src={src} alt="QR พร้อมเพย์" className="size-36" />
      <p className="text-sm text-black">สแกนจ่าย {money(amount)} บาท<br />พร้อมเพย์ {id}<br />พนักงานตรวจยอดเข้าแล้วกดบันทึก</p>
    </div>
  );
}

function PaymentDialog({ ctx, docId, onClose, onSaved }: { ctx: AcctCtx; docId: string; onClose: () => void; onSaved: () => void }) {
  const [doc, setDoc] = useState<AcctDocDetail | null>(null);
  const [method, setMethod] = useState<PayMethod>("transfer");
  const [settle, setSettle] = useState("");
  const [withWht, setWithWht] = useState(false);
  const [rate, setRate] = useState(String(ctx.settings.whtDefaultRate || 3));
  const [cert, setCert] = useState("");
  const [paidOn, setPaidOn] = useState(todayIso());
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    acctDocumentFn({ data: { docId } })
      .then((d) => {
        setDoc(d);
        setSettle(String(d.balance?.outstanding ?? d.total));
        setWithWht(d.partyKind !== "person");
      })
      .catch((e) => toast.error(errText(e)));
  }, [docId]);
  const settleN = Number(settle) || 0;
  const w = doc && withWht ? whtFor(settleN, doc.base, doc.total, Number(rate) || 0) : { base: 0, wht: 0, cash: settleN };

  async function save() {
    setBusy(true);
    try {
      await acctRecordPaymentFn({ data: { docId, kind: "payment", method, settleAmount: settleN, withWht, whtRate: withWht ? Number(rate) : undefined, whtCertNo: cert, paidOn, reference } });
      toast.success("บันทึกรับชำระแล้ว");
      onSaved();
      onClose();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        {!doc ? <p className="text-muted">กำลังโหลด…</p> : (
          <div className="grid gap-3" data-testid="pay-dialog">
            <h2 className="font-display text-lg font-semibold">รับชำระ {doc.docNo}</h2>
            <p className="text-sm text-muted">{doc.buyer.name} · ยอด {money(doc.total)} (ก่อน VAT {money(doc.base)}) · ค้าง {money(doc.balance?.outstanding)}</p>
            <div className="grid grid-cols-2 gap-2">
              <Field label="วิธีชำระ">
                <NativeSelect value={method} onChange={(e) => setMethod(e.target.value as PayMethod)} data-testid="pay-method">
                  {METHODS.map((m) => <option key={m} value={m}>{PAY_METHOD_LABEL[m]}</option>)}
                </NativeSelect>
              </Field>
              <Field label="ยอดที่ตัดหนี้ (รวมภาษีหัก ณ ที่จ่าย)"><Input value={settle} inputMode="decimal" onChange={(e) => setSettle(e.target.value)} data-testid="pay-settle" /></Field>
              <Field label="วันที่รับเงิน"><Input type="date" value={paidOn} max={todayIso()} onChange={(e) => setPaidOn(e.target.value)} /></Field>
              <Field label="อ้างอิง (เลขโอน/เช็ค)"><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={withWht} onChange={(e) => setWithWht(e.target.checked)} data-testid="pay-wht" /> ผู้จ่ายหักภาษี ณ ที่จ่าย</label>
            {withWht ? (
              <div className="grid grid-cols-2 gap-2">
                <Field label="อัตรา (%)" hint="คิดจากฐานก่อน VAT ของยอดที่ชำระ">
                  <div className="flex gap-1">
                    <Input value={rate} inputMode="decimal" onChange={(e) => setRate(e.target.value)} data-testid="pay-wht-rate" />
                    {WHT_PRESETS.map((r) => <Button key={r} type="button" size="sm" variant={Number(rate) === r ? "default" : "ghost"} onClick={() => setRate(String(r))}>{r}%</Button>)}
                  </div>
                </Field>
                <Field label="เลขที่หนังสือรับรอง 50 ทวิ"><Input value={cert} onChange={(e) => setCert(e.target.value)} data-testid="pay-wht-cert" /></Field>
              </div>
            ) : null}
            <p className="rounded-lg bg-surface-2 p-2 text-sm" data-testid="pay-preview">
              {withWht ? <>ฐานก่อน VAT {money(w.base)} · หัก ณ ที่จ่าย {money(w.wht)} · </> : null}รับเงินจริง <b>{money(w.cash)}</b> บาท
            </p>
            {method === "promptpay" ? (doc.promptpayId ? <PromptPayQr id={doc.promptpayId} amount={w.cash} /> : <p className="text-sm text-danger">ยังไม่ได้ตั้งเลขพร้อมเพย์ในตั้งค่าภาษี</p>) : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>ปิด</Button>
              <Button type="button" disabled={busy || settleN <= 0} onClick={() => void save()} data-testid="pay-save">บันทึกรับชำระ</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DepositDialog({ ctx, open, onOpenChange, onSaved }: { ctx: AcctCtx; open: boolean; onOpenChange: (v: boolean) => void; onSaved: () => void }) {
  const jobs = useGarage((s) => s.jobs);
  const [jobRef, setJobRef] = useState("");
  const [payer, setPayer] = useState("");
  const [kind, setKind] = useState<PartyKind>("person");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [amount, setAmount] = useState("");
  const [needTax, setNeedTax] = useState(false);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await acctRecordPaymentFn({ data: { kind: "deposit", method, settleAmount: Number(amount) || 0, jobRef, payerName: payer, partyKind: kind, depositTaxInvoice: needTax } });
      toast.success("บันทึกเงินมัดจำแล้ว");
      onSaved();
      onOpenChange(false);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <div className="grid gap-3">
          <h2 className="font-display text-lg font-semibold">รับเงินมัดจำ</h2>
          <Field label="ใบงาน">
            <NativeSelect value={jobRef} onChange={(e) => setJobRef(e.target.value)}>
              <option value="">— ไม่ระบุ —</option>
              {jobs.slice(0, 300).map((j) => <option key={j.id} value={j.id}>{j.jobNumber} · {j.plate}</option>)}
            </NativeSelect>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="ผู้จ่าย"><Input value={payer} onChange={(e) => setPayer(e.target.value)} /></Field>
            <Field label="ประเภท">
              <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as PartyKind)}>
                {(Object.keys(PARTY_KIND_LABEL) as PartyKind[]).map((k) => <option key={k} value={k}>{PARTY_KIND_LABEL[k]}</option>)}
              </NativeSelect>
            </Field>
            <Field label="วิธีชำระ">
              <NativeSelect value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
                {METHODS.map((m) => <option key={m} value={m}>{PAY_METHOD_LABEL[m]}</option>)}
              </NativeSelect>
            </Field>
            <Field label="จำนวนเงิน"><Input value={amount} inputMode="decimal" onChange={(e) => setAmount(e.target.value)} /></Field>
          </div>
          {ctx.settings.vatRegistered ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={needTax} onChange={(e) => setNeedTax(e.target.checked)} data-testid="deposit-tax-now" /> ออกใบกำกับภาษีตอนรับมัดจำนี้ (ไม่ติ๊ก = ออกใบกำกับภาษีทีหลังตอนใบสุดท้าย สำหรับยอดเต็ม)
            </label>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>ปิด</Button>
            <Button type="button" disabled={busy || !(Number(amount) > 0)} onClick={() => void save()}>บันทึก</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
