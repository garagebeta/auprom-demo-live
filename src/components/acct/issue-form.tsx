import { useNavigate } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AcctCtx } from "@/components/acct/ctx";
import { acctDocumentFn, acctIssueFn, acctPaymentsFn } from "@/lib/acct/acct.functions";
import { errText, jobBillTargets, money } from "@/lib/acct/client";
import { DOC_TYPE_LABEL, DOC_TYPES, isValidTaxId, LINE_KIND_LABEL, PARTY_KIND_LABEL, TAX_DOC_TYPES, type AcctDocDetail, type AcctPayment, type DocLine, type DocType, type LineKind, type PartyKind } from "@/lib/acct/types";
import { computeTotals } from "@/lib/acct/vat";
import { useGarage } from "@/lib/store";

type Row = { kind: LineKind; name: string; qty: string; unit: string; unitPrice: string };
const toRow = (l: DocLine): Row => ({ kind: l.kind, name: l.name, qty: String(l.qty), unit: l.unit ?? "", unitPrice: String(l.unitPrice) });
const emptyRow = (kind: LineKind = "labor"): Row => ({ kind, name: "", qty: "1", unit: kind === "labor" ? "งาน" : "ชิ้น", unitPrice: "" });
type Buyer = { kind: PartyKind; name: string; taxId: string; branchKind: "hq" | "branch"; branchNo: string; address: string; phone: string };
const emptyBuyer: Buyer = { kind: "person", name: "", taxId: "", branchKind: "hq", branchNo: "", address: "", phone: "" };

export function IssueForm({ ctx, jobId, initialType, refDocId, depositId }: { ctx: AcctCtx; jobId?: string; initialType?: DocType; refDocId?: string; depositId?: string }) {
  const navigate = useNavigate();
  const jobs = useGarage((s) => s.jobs);
  const customers = useGarage((s) => s.customers);
  const { settings, parties } = ctx;
  const allowed = DOC_TYPES.filter((t) => settings.vatRegistered || !TAX_DOC_TYPES.includes(t));
  const [docType, setDocType] = useState<DocType>(initialType && allowed.includes(initialType) ? initialType : "quotation");
  const [refDoc, setRefDoc] = useState<AcctDocDetail | null>(null);
  const [job, setJob] = useState(jobId ?? "");
  const [target, setTarget] = useState("");
  const [partyId, setPartyId] = useState("");
  const [buyer, setBuyer] = useState<Buyer>(emptyBuyer);
  const [rows, setRows] = useState<Row[]>([emptyRow("labor")]);
  const [discount, setDiscount] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [combined, setCombined] = useState(false);
  const [reason, setReason] = useState("");
  const [warranty, setWarranty] = useState("");
  const [mileage, setMileage] = useState("");
  const [note, setNote] = useState("");
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  const [deposit, setDeposit] = useState<AcctPayment | null>(null);
  const [depositErr, setDepositErr] = useState("");
  // ใบกำกับภาษีค่ามัดจำ: ยอด = เงินมัดจำ (รวม VAT) ระบบกำหนดให้ แก้ไม่ได้
  useEffect(() => {
    if (!depositId) return;
    acctPaymentsFn({ data: {} })
      .then((all) => {
        const d = all.find((x) => x.paymentId === depositId) ?? null;
        if (!d || d.kind !== "deposit") return setDepositErr("ไม่พบเงินมัดจำ");
        setDeposit(d);
        setDocType("tax_invoice");
        if (d.jobRef) setJob(d.jobRef);
        if (d.payerName) setBuyer((b) => ({ ...b, name: d.payerName, kind: d.partyKind }));
      })
      .catch((e) => setDepositErr(errText(e)));
  }, [depositId]);
  const jobObj = jobs.find((j) => j.id === job);
  const targets = useMemo(() => (jobObj ? jobBillTargets(jobObj) : []), [jobObj]);
  const party = parties.find((p) => p.partyId === partyId);
  const isNote = docType === "credit_note" || docType === "debit_note";

  // เอกสารอ้างอิง: ใช้ผู้ซื้อ/ใบงาน/รายการเดิม
  useEffect(() => {
    if (!refDocId) return;
    acctDocumentFn({ data: { docId: refDocId } })
      .then((d) => {
        setRefDoc(d);
        if (d.jobRef) setJob(d.jobRef);
        if (d.partyId) setPartyId(d.partyId);
        setRows(isNoteType(initialType) ? [{ kind: "other", name: "", qty: "1", unit: "", unitPrice: "" }] : d.lines.map(toRow));
        setDiscount(isNoteType(initialType) ? "" : d.discount ? String(d.discount) : "");
      })
      .catch((e) => toast.error(errText(e)));
  }, [refDocId, initialType]);

  // ใบงาน → ผู้รับเอกสาร → รายการ ค่าแรง/ค่าอะไหล่
  useEffect(() => {
    if (refDocId || !targets.length) return;
    setTarget((t) => (targets.some((x) => x.value === t) ? t : targets[0].value));
  }, [targets, refDocId]);
  useEffect(() => {
    if (refDocId) return;
    const t = targets.find((x) => x.value === target);
    if (!t || !jobObj) return;
    setRows(t.lines.length ? t.lines.map(toRow) : [emptyRow("labor")]);
    if (t.insurer) {
      const ins = parties.find((p) => p.kind === "insurer" && p.name.trim() === t.insurer.trim());
      setPartyId(ins?.partyId ?? "");
      if (!ins) setBuyer({ ...emptyBuyer, kind: "insurer", name: t.insurer });
    } else {
      const cust = customers.find((c) => c.id === jobObj.customerId);
      const linked = cust ? parties.find((p) => p.ref === cust.id) : undefined;
      setPartyId(linked?.partyId ?? "");
      if (!linked) setBuyer({ ...emptyBuyer, name: cust?.name ?? "", address: cust?.address ?? "", phone: cust?.phone ?? "", taxId: cust?.taxId ?? "" });
    }
  }, [target, targets, jobObj, parties, customers, refDocId]);

  const lines: DocLine[] = depositId
    ? deposit
      ? [{ kind: "other", name: `เงินมัดจำ${jobObj ? ` ใบงาน ${jobObj.jobNumber}` : ""}`, qty: 1, unit: "", unitPrice: deposit.settleAmount }]
      : []
    : rows
        .filter((r) => r.name.trim())
        .map((r) => ({ kind: r.kind, name: r.name.trim(), qty: Number(r.qty) || 0, unit: r.unit.trim(), unitPrice: Number(r.unitPrice) || 0 }));
  const totals = computeTotals(lines, { discount: depositId ? 0 : Number(discount) || 0, vatRegistered: settings.vatRegistered, vatRate: settings.vatRate, pricesIncludeVat: depositId ? true : settings.pricesIncludeVat });
  const useRefBuyer = Boolean(refDoc) && !partyId;
  const buyerTaxBad = !party && !useRefBuyer && buyer.taxId.trim() !== "" && !isValidTaxId(buyer.taxId);

  async function submit() {
    if (docType === "credit_note" && refDoc?.docType === "tax_invoice_abb" && !settings.cnAllowAbbreviated) return toast.error("ออกใบลดหนี้อ้างอิงใบกำกับภาษีอย่างย่อไม่ได้");
    if (!deposit && !lines.length) return toast.error("ใส่รายการอย่างน้อย 1 รายการ");
    if (buyerTaxBad) return toast.error("เลขประจำตัวผู้เสียภาษีผู้ซื้อไม่ถูกต้อง");
    setBusy(true);
    try {
      const doc = await acctIssueFn({
        data: {
          docType,
          jobRef: job || undefined,
          refDocId: refDocId || undefined,
          depositPaymentId: deposit?.paymentId,
          partyId: partyId || undefined,
          ...(party || useRefBuyer ? {} : { buyer }),
          lines,
          discount: Number(discount) || 0,
          dueDate: dueDate || undefined,
          combinedReceipt: combined,
          reason,
          warranty,
          note,
          ...(mileage.trim() ? { vehicle: { mileage: mileage.trim() } } : {}),
        },
      });
      toast.success(`ออก ${doc.docNo} แล้ว`);
      void navigate({ to: "/print/acct/$docId", params: { docId: doc.docId } });
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!settings.canIssue) return <Card className="p-4 text-sm text-muted">บทบาทนี้ดูเอกสารได้อย่างเดียว</Card>;
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const recentJobs = [...jobs].filter((j) => j.status !== "cancelled").sort((a, b) => (b.receivedAt || b.createdAt).localeCompare(a.receivedAt || a.createdAt)).slice(0, 300);

  return (
    <div className="grid gap-3" data-testid="issue-form">
      {depositId ? (
        <Card className="p-3 text-sm" data-testid="deposit-tax-banner">
          {depositErr ? <span className="text-danger">{depositErr}</span> : deposit ? (
            <>ใบกำกับภาษีค่ามัดจำ · รับมัดจำ {deposit.paidOn} · {deposit.payerName || "—"} · {money(deposit.settleAmount)} บาท (รวม VAT) · ใบกำกับภาษีใบสุดท้ายจะหักส่วนนี้ออกจากรายงานภาษีขายเพื่อไม่ให้ VAT ซ้ำ</>
          ) : "กำลังโหลดเงินมัดจำ…"}
        </Card>
      ) : null}
      <Card className="grid gap-3 p-4 md:grid-cols-3">
        <Field label="ประเภทเอกสาร">
          <NativeSelect value={docType} onChange={(e) => setDocType(e.target.value as DocType)} data-testid="issue-type">
            {allowed.map((t) => <option key={t} value={t}>{DOC_TYPE_LABEL[t]}</option>)}
          </NativeSelect>
        </Field>
        <Field label="จากใบงาน" hint={refDoc ? `อ้างอิง ${refDoc.docNo}` : "เลือกใบงานเพื่อดึงรายการค่าแรง/ค่าอะไหล่ และข้อมูลรถ"}>
          <NativeSelect value={job} onChange={(e) => setJob(e.target.value)} disabled={Boolean(refDoc?.jobRef)} data-testid="issue-job">
            <option value="">— ไม่อ้างใบงาน —</option>
            {recentJobs.map((j) => <option key={j.id} value={j.id}>{j.jobNumber || j.id.slice(0, 6)} · {j.plate} · {j.brand} {j.model}</option>)}
          </NativeSelect>
        </Field>
        {targets.length && !refDoc ? (
          <Field label="ดึงรายการจาก">
            <NativeSelect value={target} onChange={(e) => setTarget(e.target.value)} data-testid="issue-target">
              {targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </NativeSelect>
          </Field>
        ) : null}
        {!settings.vatRegistered ? <p className="text-xs text-muted md:col-span-3">อู่ไม่ได้จด VAT — ซ่อนใบกำกับภาษี/ใบลดหนี้/ใบเพิ่มหนี้ (เซิร์ฟเวอร์ปฏิเสธด้วย)</p> : null}
      </Card>

      <Card className="grid gap-3 p-4">
        <h2 className="font-semibold">ผู้ซื้อ</h2>
        <Field label="ลูกค้า / บริษัทประกัน ที่บันทึกไว้">
          <NativeSelect value={partyId} onChange={(e) => setPartyId(e.target.value)} data-testid="issue-party">
            <option value="">{refDoc ? `ตามเอกสารอ้างอิง (${refDoc.buyer.name || "เงินสด"})` : "— กรอกเอง —"}</option>
            {parties.filter((p) => p.active).map((p) => <option key={p.partyId} value={p.partyId}>{PARTY_KIND_LABEL[p.kind]} · {p.name}</option>)}
          </NativeSelect>
        </Field>
        {!party && !useRefBuyer ? (
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="ประเภท">
              <NativeSelect value={buyer.kind} onChange={(e) => setBuyer({ ...buyer, kind: e.target.value as PartyKind })}>
                {(Object.keys(PARTY_KIND_LABEL) as PartyKind[]).map((k) => <option key={k} value={k}>{PARTY_KIND_LABEL[k]}</option>)}
              </NativeSelect>
            </Field>
            <Field label="ชื่อ"><Input value={buyer.name} onChange={(e) => setBuyer({ ...buyer, name: e.target.value })} data-testid="buyer-name" /></Field>
            <Field label="เลขประจำตัวผู้เสียภาษี" hint={buyerTaxBad ? <span className="text-danger">เลขไม่ถูกต้อง</span> : "13 หลัก (ถ้ามี)"}>
              <Input value={buyer.taxId} inputMode="numeric" onChange={(e) => setBuyer({ ...buyer, taxId: e.target.value })} data-testid="buyer-tax" />
            </Field>
            <Field label="สาขา">
              <div className="flex gap-2">
                <NativeSelect value={buyer.branchKind} onChange={(e) => setBuyer({ ...buyer, branchKind: e.target.value as "hq" | "branch" })}>
                  <option value="hq">สำนักงานใหญ่</option><option value="branch">สาขา</option>
                </NativeSelect>
                {buyer.branchKind === "branch" ? <Input value={buyer.branchNo} placeholder="เลขสาขา" onChange={(e) => setBuyer({ ...buyer, branchNo: e.target.value })} /> : null}
              </div>
            </Field>
            <Field label="ที่อยู่" className="md:col-span-2"><Input value={buyer.address} onChange={(e) => setBuyer({ ...buyer, address: e.target.value })} data-testid="buyer-address" /></Field>
          </div>
        ) : party ? (
          <p className="text-sm text-muted">{party.address} {party.taxId ? `· เลขผู้เสียภาษี ${party.taxId}` : ""} {party.creditDays ? `· เครดิต ${party.creditDays} วัน` : ""}</p>
        ) : null}
        {party?.kind === "insurer" && party.requiredDocs.length ? (
          <div className="grid gap-1 rounded-lg bg-surface-2 p-3 text-sm" data-testid="insurer-checklist">
            <b>เอกสารที่ {party.name} ต้องใช้</b>
            {party.requiredDocs.map((d) => (
              <label key={d} className="flex items-center gap-2">
                <input type="checkbox" checked={Boolean(checked[d])} onChange={(e) => setChecked({ ...checked, [d]: e.target.checked })} /> {d}
              </label>
            ))}
          </div>
        ) : null}
      </Card>

      <Card className="grid gap-2 p-4">
        <h2 className="font-semibold">{isNote ? (docType === "credit_note" ? "รายการที่ลดหนี้ (มูลค่าที่ลด)" : "รายการที่เพิ่มหนี้ (มูลค่าที่เพิ่ม)") : "รายการ"}</h2>
        {depositId ? (
          <p className="text-sm" data-testid="deposit-tax-line">{lines[0]?.name ?? "เงินมัดจำ"} · {money(deposit?.settleAmount ?? 0)} บาท (ราคารวม VAT — ระบบกำหนดตามยอดเงินมัดจำ)</p>
        ) : (
        <>
        <p className="text-xs text-muted">ราคาที่ใส่ = {settings.vatRegistered ? (settings.pricesIncludeVat ? "ราคารวม VAT" : "ราคาก่อน VAT") : "ราคาขาย (ไม่มี VAT)"}</p>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[7rem_1fr_4.5rem_4.5rem_7rem_2.5rem] gap-2" data-testid="line-row">
            <NativeSelect value={r.kind} onChange={(e) => set(i, { kind: e.target.value as LineKind })}>
              {(Object.keys(LINE_KIND_LABEL) as LineKind[]).map((k) => <option key={k} value={k}>{LINE_KIND_LABEL[k]}</option>)}
            </NativeSelect>
            <Input value={r.name} placeholder="รายการ" onChange={(e) => set(i, { name: e.target.value })} data-testid="line-name" />
            <Input value={r.qty} inputMode="decimal" onChange={(e) => set(i, { qty: e.target.value })} data-testid="line-qty" />
            <Input value={r.unit} placeholder="หน่วย" onChange={(e) => set(i, { unit: e.target.value })} />
            <Input value={r.unitPrice} inputMode="decimal" placeholder="ราคา/หน่วย" onChange={(e) => set(i, { unitPrice: e.target.value })} data-testid="line-price" />
            <Button type="button" variant="ghost" size="icon-sm" aria-label="ลบ" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
          </div>
        ))}
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => setRows((rs) => [...rs, emptyRow("labor")])}><Plus className="size-4" /> ค่าแรง</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setRows((rs) => [...rs, emptyRow("part")])}><Plus className="size-4" /> ค่าอะไหล่</Button>
        </div>
        </>
        )}
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="ส่วนลดทั้งใบ"><Input value={discount} inputMode="decimal" onChange={(e) => setDiscount(e.target.value)} /></Field>
          <Field label="ครบกำหนดชำระ" hint={party?.creditDays ? `ว่าง = ${party.creditDays} วันตามเครดิต` : undefined}><Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
          <Field label="เลขไมล์ (ถ้าต่างจากใบงาน)"><Input value={mileage} onChange={(e) => setMileage(e.target.value)} /></Field>
          {docType === "tax_invoice" || docType === "tax_invoice_abb" ? (
            <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={combined} onChange={(e) => setCombined(e.target.checked)} data-testid="issue-combined" /> เป็นใบเสร็จรับเงินด้วย</label>
          ) : null}
        </div>
        {isNote ? <Field label="เหตุผล (จำเป็น)"><Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="issue-reason" /></Field> : null}
        {docType === "receipt" ? <Field label="การรับประกัน" hint={`ว่าง = ใช้ข้อความจากตั้งค่า (${settings.warrantyText || "ยังไม่ได้ตั้ง"})`}><Input value={warranty} onChange={(e) => setWarranty(e.target.value)} /></Field> : null}
        <Field label="หมายเหตุ"><Textarea value={note} rows={2} onChange={(e) => setNote(e.target.value)} /></Field>
      </Card>

      <Card className="flex flex-wrap items-center gap-4 p-4" data-testid="issue-totals">
        <span>ค่าแรง {money(totals.sumLabor)}</span>
        <span>ค่าอะไหล่ {money(totals.sumParts)}</span>
        {settings.vatRegistered ? <span>ก่อน VAT {money(totals.base)} · VAT {money(totals.vat)}</span> : null}
        <b>รวม {money(totals.total)} บาท</b>
        <Button type="button" className="ml-auto" disabled={busy} onClick={() => void submit()} data-testid="issue-submit">ออก{DOC_TYPE_LABEL[docType]}</Button>
      </Card>
      <p className="text-xs text-muted">ออกแล้วแก้ไม่ได้ · เลขที่เอกสารรันต่อเนื่องอัตโนมัติ · วันที่เอกสาร = วันนี้ (เวลาไทย)</p>
    </div>
  );
}

function isNoteType(t?: DocType) {
  return t === "credit_note" || t === "debit_note";
}
