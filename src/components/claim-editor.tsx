import { Link } from "@tanstack/react-router";
import { Banknote, Plus, Printer, Trash2, ChevronDown, ReceiptText } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { buildBill, invoiceReady, money2 } from "@/lib/print-docs";
import { ClaimPaymentBadge } from "@/components/status-badge";
import { InsurerPicker } from "@/components/insurer-picker";
import { ClaimDamageList, SideChargeTable } from "@/components/claim-lines";
import { DateField } from "@/components/date-field";
import { DOC_FEATURES_ON } from "@/lib/doc-features";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input, NativeSelect } from "@/components/ui/input";
import { MoneyInput } from "@/components/money-input";
import { Textarea } from "@/components/ui/textarea";
import {
  CLAIM_PAYMENT_HINT,
  CLAIM_PAYMENT_LABEL,
  CLAIM_TITLES,
} from "@/lib/constants";
import {
  claimCost,
  claimOutstanding,
  claimProfit,
  claimSideIncome,
  jobClaims,
  patchClaimStatus,
} from "@/lib/claims";
import { chargeRows } from "@/lib/side-charges";
import { CashWork } from "@/components/cost-breakdown";
import { createId, cn } from "@/lib/utils";
import { emptyPartLine } from "@/lib/parts";
import { useGarage } from "@/lib/store";
import { addExtraInvoice, addExtraQuote, hideQuote, removeExtraQuote, restoreInvoice, showQuote, skipInvoice } from "@/lib/doc-actions";
import type { ClaimPaymentStatus, InsuranceClaim, Job } from "@/lib/types";
import { CLAIM_PAYMENT_STATUSES } from "@/lib/types";
import { baht, cashAddonOf } from "@/lib/format";

export function ClaimSheets({
  job,
  view,
  onView,
  onAdd,
  onUpdate,
  onRemove,
  showCost = true,
}: {
  job: Job;
  view: "total" | "split";
  onView: (v: "total" | "split") => void;
  onAdd: () => void;
  onUpdate: (claimId: string, patch: Partial<InsuranceClaim>) => void;
  onRemove: (claimId: string) => void;
  showCost?: boolean;
}) {
  const claims = jobClaims(job);
  const updateJob = useGarage((s) => s.updateJob);
  const cash = cashAddonOf(job);
  const lines = job.cashLines ?? [];

  function addCashLine() {
    updateJob(job.id, { cashLines: [...lines, emptyPartLine(createId())] });
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display font-semibold">ใบเคลม {claims.length} ใบ</h2>
          <p className="mt-1 text-sm text-muted">{showCost ? "รถคันนี้แยกใบได้ — กำไรและสถานะเงินของแต่ละใบ" : "รถคันนี้แยกใบได้ — สถานะเงินของแต่ละใบ"}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
            <button
              type="button"
              onClick={() => onView("total")}
              className={cn(
                "h-11 rounded-lg px-3 text-sm font-medium",
                view === "total" ? "bg-surface text-foreground shadow-border" : "text-muted",
              )}
            >
              ยอดรวม
            </button>
            <button
              type="button"
              onClick={() => onView("split")}
              className={cn(
                "h-11 rounded-lg px-3 text-sm font-medium",
                view === "split" ? "bg-surface text-foreground shadow-border" : "text-muted",
              )}
            >
              แยกใบ
            </button>
          </div>
          <Button type="button" variant="outline" onClick={onAdd}>
            <Plus className="size-4" />
            เพิ่มใบเคลม
          </Button>
          <div className="cash-tools">
            <button type="button" className="icon-act" data-tip="เพิ่มงานเงินสด" aria-label="เพิ่มงานเงินสด" onClick={addCashLine}>
              <Banknote className="size-5" />
            </button>
            {lines.length > 0 ? (
              <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ bill: "customer" }} className="icon-act icon-print" data-tip="พิมพ์งานเงินสด" aria-label="พิมพ์งานเงินสด">
                <Printer className="size-5" />
              </Link>
            ) : null}
            {cash.sell > 0 ? <span className="cash-sum tabular">{baht(cash.sell)}</span> : null}
          </div>
        </div>
      </div>
      <DocExtras job={job} />
      {lines.length > 0 ? <CashWork job={job} showCost={showCost} onChange={(patch) => updateJob(job.id, patch)} /> : null}

      {claims.length === 0 ? (
        <p className="rounded-xl bg-surface p-6 text-center text-sm text-muted shadow-border">
          ยังไม่มีใบเคลม — กดเพิ่มใบเคลมเพื่อแยกงานประกันของคันนี้
        </p>
      ) : view === "total" ? (
        <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
          <table className="vlines w-full min-w-[40rem] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-border">
                <th className="px-3 py-2.5 font-medium">ใบเคลม</th>
                <th className="px-3 py-2.5 font-medium">เลขเคลม</th>
                <th className="px-3 py-2.5 font-medium">สถานะเงิน</th>
                <th className="px-3 py-2.5 font-medium">นัดรับเงิน</th>
                <th className="px-3 py-2.5 text-right font-medium">ประกันอนุมัติ</th>
                {showCost ? <th className="px-3 py-2.5 text-right font-medium">กำไร</th> : null}
                <th className="px-3 py-2.5 text-right font-medium">ค้างรับ</th>
              </tr>
            </thead>
            <tbody>
              {claims.map((claim) => {
                const profit = claimProfit(claim);
                return (
                  <tr key={claim.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        className="text-left font-medium hover:underline"
                        onClick={() => onView("split")}
                      >
                        {claim.title}
                      </button>
                      <p className="text-xs text-muted">{claim.insuranceCompany}</p>
                    </td>
                    <td className="px-3 py-2.5 text-muted">{claim.claimNumber || "—"}</td>
                    <td className="px-3 py-2.5">
                      <ClaimPaymentBadge status={claim.paymentStatus} />
                    </td>
                    <td className="px-3 py-2.5 text-muted">
                      {claim.paymentDueAt || "—"}
                    </td>
                    <td className="tabular px-3 py-2.5 text-right">{baht(claim.paidAmount || 0)}</td>
                    {showCost ? (
                    <td
                      className={cn(
                        "tabular px-3 py-2.5 text-right font-medium",
                        profit >= 0 ? "text-ok" : "text-danger",
                      )}
                    >
                      {baht(profit)}
                    </td>
                    ) : null}
                    <td className="tabular px-3 py-2.5 text-right">{baht(claimOutstanding(claim))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        claims.map((claim, index) => (
          <ClaimCard
            key={claim.id}
            index={index}
            claim={claim}
            job={job}
            showCost={showCost}
            onChange={(patch) => onUpdate(claim.id, patch)}
            onRemove={() => onRemove(claim.id)}
            canRemove={claims.length > 0}
          />
        ))
      )}
    </div>
  );
}

function ClaimCard({
  index,
  claim,
  job,
  onChange,
  onRemove,
  canRemove,
  showCost,
}: {
  index: number;
  claim: InsuranceClaim;
  job: Job;
  onChange: (patch: Partial<InsuranceClaim>) => void;
  onRemove: () => void;
  canRemove: boolean;
  showCost: boolean;
}) {
  const shop = useGarage((s) => s.shop);
  const preset =
    claim.title === "เคลมรถเรา" || claim.title === "เคลมรถประกัน"
      ? "เคลมรถประกัน"
      : claim.title === "เคลมคู่กรณี" || claim.title === "เคลมรถคู่กรณี"
        ? "เคลมรถคู่กรณี"
        : "";
  const other = preset ? "" : claim.title;
  const profit = claimProfit(claim);
  const side = claimSideIncome(claim);
  const ded = claim.deductibleCollected ? Number(claim.deductible?.insurer || claim.deductible?.garage || 0) : 0;
  const exRaw = chargeRows(claim).find((row) => row.label === "ค่า EX")?.amount ?? 0;
  const ex = exRaw > 0 ? exRaw : ded;
  const fromEmcs = claim.source === "emcs" || Boolean(claim.emcsImport);
  const [open, setOpen] = useState(!fromEmcs);
  const [extrasOpen, setExtrasOpen] = useState(false);

  return (
    <Card className="grid gap-4 p-4">
      <button
        type="button"
        className="flex items-start justify-between gap-2 text-left"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <div className="min-w-0">
          <p className="text-xs text-muted">ใบที่ {index + 1}</p>
          <p className="font-display font-semibold">{preset || claim.title || "ใบเคลม"}</p>
          {open ? null : (
            <p className="mt-1 text-sm text-muted">
              {claim.claimNumber ? `เลขเคลม ${claim.claimNumber} · ` : ""}ค่าเพิ่ม {baht(side)}{showCost ? ` · กำไร ${baht(profit)}` : ""} · กดเพื่อเปิด
            </p>
          )}
        </div>
        <span className="flex items-center gap-2">
          <ClaimPaymentBadge status={claim.paymentStatus} />
          {canRemove ? (
            <button
              type="button"
              className="rounded-lg p-1 text-danger"
              aria-label="ลบใบเคลม"
              onClick={(event) => {
                event.stopPropagation();
                if (!window.confirm("ลบใบเคลมนี้ และใบแจ้งหนี้ของใบนี้?")) return;
                onRemove();
                toast.success("ลบใบเคลมและใบแจ้งหนี้แล้ว");
              }}
            >
              <Trash2 className="size-4" />
            </button>
          ) : null}
          <ChevronDown className={cn("size-5 text-muted transition", open && "rotate-180")} />
        </span>
      </button>
      <ClaimInvoiceBar job={job} claim={claim} />
      <ClaimQuoteBar job={job} />

      {open ? (
        <>
      <div className="auto-grid grid gap-3">
        <div className="col-span-full grid gap-2">
          <p className="text-sm font-medium">ชื่อใบเคลม</p>
          <div className="grid grid-cols-2 gap-2">
            {CLAIM_TITLES.map((title) => (
              <button
                key={title}
                type="button"
                onClick={() => onChange({ title })}
                className={cn(
                  "h-11 rounded-lg text-sm font-medium shadow-border",
                  preset === title ? "bg-primary text-primary-foreground" : "bg-surface text-muted",
                )}
              >
                {title}
              </button>
            ))}
          </div>
          <Field label="อื่นๆ">
            <Input
              value={other}
              onChange={(e) => onChange({ title: e.target.value })}
              placeholder="พิมพ์ชื่อใบเคลมเอง ถ้าไม่ใช่สองรายการด้านบน"
            />
          </Field>
        </div>
        <Field label="เลขเคลม">
          <Input
            value={claim.claimNumber}
            onChange={(e) => onChange({ claimNumber: e.target.value })}
            placeholder="เลขที่เคลม / กรมธรรม์"
          />
        </Field>
        {DOC_FEATURES_ON ? (<>
        <Field label="เลข E-Claim">
          <Input value={claim.eclaimNo ?? ""} onChange={(e) => onChange({ eclaimNo: e.target.value })} placeholder="เช่น RDE6…" />
        </Field>
        <Field label="เลขรับแจ้ง">
          <Input value={claim.notifyNo ?? ""} onChange={(e) => onChange({ notifyNo: e.target.value })} />
        </Field>
        <Field label="เลขกรมธรรม์">
          <Input value={claim.policyNo ?? ""} onChange={(e) => onChange({ policyNo: e.target.value })} />
        </Field>
        <Field label="ผู้เอาประกัน">
          <Input value={claim.insuredName ?? ""} onChange={(e) => onChange({ insuredName: e.target.value })} />
        </Field>
        </>) : null}
        <div className="col-span-full">
          <p className="mb-2 text-sm font-medium">บริษัทประกัน</p>
          <InsurerPicker
            value={claim.insuranceCompany}
            suggestions={shop.insurers}
            onChange={(insuranceCompany) => onChange({ insuranceCompany })}
          />
        </div>
        <Field label="สถานะเงินจากประกัน">
          <NativeSelect
            value={claim.paymentStatus}
            onChange={(e) =>
              onChange(patchClaimStatus(claim, e.target.value as ClaimPaymentStatus))
            }
          >
            {CLAIM_PAYMENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {CLAIM_PAYMENT_LABEL[s]}
              </option>
            ))}
          </NativeSelect>
          <p className="mt-1 text-xs text-subtle">{CLAIM_PAYMENT_HINT[claim.paymentStatus]}</p>
        </Field>
        <DateField
          label="วันนัดรับเงิน"
          value={claim.paymentDueAt}
          onChange={(paymentDueAt) => onChange({ paymentDueAt })}
        />
      </div>

      <div className="auto-grid grid gap-3">
        {showCost ? (
          <>
        <Field label="ต้นทุนอื่น">
          <MoneyInput value={claim.costOther || 0} onChange={(costOther) => onChange({ costOther })} />
        </Field>
        <Field label="หมายเหตุต้นทุนอื่น">
          <Input
            value={claim.costOtherNote || ""}
            onChange={(e) => onChange({ costOtherNote: e.target.value })}
            placeholder="เช่น ค่าขนส่ง ค่าสี"
          />
        </Field>
          </>
        ) : null}
        <Field label="ราคาอู่เสนอ" hint={showCost ? "ไม่นำไปคิดกำไร" : undefined}>
          <MoneyInput value={claim.quotedPrice || 0} onChange={(quotedPrice) => onChange({ quotedPrice })} />
        </Field>
        <Field label="ส่วนลด">
          <MoneyInput value={claim.discount || 0} onChange={(discount) => onChange({ discount })} />
        </Field>
        <Field label="ประกันอนุมัติ">
          <MoneyInput value={claim.paidAmount || 0} onChange={(paidAmount) => onChange({ paidAmount })} />
        </Field>
        <DateField
          label="วันที่อนุมัติ"
          value={claim.approvedAt || ""}
          onChange={(approvedAt) => onChange({ approvedAt })}
        />
      </div>

      <ClaimDamageList parts={claim.damages ?? []} onChange={(damages) => onChange({ damages })} />
      <div className="grid gap-2 border-t border-border pt-4">
        <button type="button" className="flex items-center justify-between gap-2 text-left" aria-expanded={extrasOpen} onClick={() => setExtrasOpen((value) => !value)}>
          <div>
            <p className="text-sm font-medium">ค่าเพิ่ม</p>
            <p className="text-xs text-muted">
              {extrasOpen ? "กรอกราคาและวันที่เก็บได้ แก้ภายหลังได้ ไม่รวมในต้นทุน" : ex > 0 ? `ค่า EX ${baht(ex)}` : side > 0 ? `รวม ${baht(side)}` : "พับอยู่"}
            </p>
          </div>
          {!extrasOpen && (ex > 0 || side > 0) ? <span className="tabular text-sm font-semibold">{baht(ex > 0 ? ex : side)}</span> : null}
          <ChevronDown className={cn("size-5 shrink-0 text-muted transition", extrasOpen && "rotate-180")} />
        </button>
        {extrasOpen ? (
          <SideChargeTable
            lines={claim}
            onChange={(charges) => onChange({ charges, extras: [], oldDamages: [] })}
          />
        ) : null}
      </div>

      <Field label="หมายเหตุใบนี้">
        <Textarea
          value={claim.notes}
          onChange={(e) => onChange({ notes: e.target.value })}
          rows={2}
          placeholder="เช่น รอสำรวจภัย / โอนเข้าบัญชีอู่"
        />
      </Field>

      {showCost ? (
      <div className="auto-grid grid gap-3 border-t border-border pt-4">
        <Field label="ต้นทุนอะไหล่">
          <MoneyInput value={claim.costParts || 0} onChange={(costParts) => onChange({ costParts })} />
        </Field>
        <Field label="ต้นทุนค่าแรง">
          <MoneyInput value={claim.costLabor || 0} onChange={(costLabor) => onChange({ costLabor })} />
        </Field>
      </div>
      ) : null}

      <div className="auto-grid auto-grid-sm grid gap-2">
        {showCost ? (
        <div className="rounded-xl bg-surface-2 px-3 py-2">
          <p className="text-xs text-muted">ต้นทุน</p>
          <p className="tabular text-sm font-semibold">{baht(claimCost(claim))}</p>
        </div>
        ) : null}
        <div className="rounded-xl bg-surface-2 px-3 py-2">
          <p className="text-xs text-muted">ประกันอนุมัติ</p>
          <p className="tabular text-sm font-semibold">{baht(claim.paidAmount || 0)}</p>
        </div>
        {showCost ? (
        <div className="rounded-xl bg-surface-2 px-3 py-2">
          <p className="text-xs text-muted">กำไร/ขาดทุน</p>
          <p className={cn("tabular text-sm font-semibold", profit >= 0 ? "text-ok" : "text-danger")}>{baht(profit)}</p>
        </div>
        ) : null}
      </div>

      {canRemove ? (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="justify-self-start text-danger"
          aria-label="ลบใบเคลม"
          onClick={() => {
            if (!window.confirm("ลบใบเคลมนี้?")) return;
            onRemove();
          }}
        >
          <Trash2 className="size-4" />
        </Button>
      ) : null}
        </>
      ) : null}
    </Card>
  );
}

/** ปุ่มใบแจ้งหนี้/วางบิลของเคลมใบนี้ (ฝั่งบริษัทประกัน) — เปิดหน้าพิมพ์พร้อมเลือกผู้รับวางบิลให้แล้ว */
function ClaimInvoiceBar({ job, claim }: { job: Job; claim: InsuranceClaim }) {
  const updateJob = useGarage((s) => s.updateJob);
  if (!DOC_FEATURES_ON) return null;
  const billTo = `insurer:${claim.id}`;
  const skipped = (job.invoiceSkip ?? []).includes(billTo);
  const bill = buildBill(job, jobClaims(job), billTo);
  const company = claim.insuranceCompany || job.insuranceCompany || "บริษัทประกัน";
  if (skipped) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border px-3 py-2" data-testid="claim-invoice-bar">
        <p className="text-sm text-muted">ใบแจ้งหนี้ของเคลมนี้ถูกเอาออกจากเอกสาร</p>
        <Button type="button" size="sm" variant="outline" onClick={() => { updateJob(job.id, restoreInvoice(job, billTo)); toast.success("เพิ่มใบแจ้งหนี้กลับแล้ว"); }}>
          <Plus className="size-4" />เพิ่มใบแจ้งหนี้
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-2/60 px-3 py-2" data-testid="claim-invoice-bar">
      <p className="text-sm">
        วางบิล <span className="font-medium">{company}</span>
        <span className="text-muted"> · ยอดสุทธิ </span>
        <span className="tabular font-semibold">{money2(bill.net)}</span>
        <span className="text-muted"> บาท</span>
      </p>
      <span className="flex flex-wrap gap-2">
        {invoiceReady(job.status) ? (
          <Button asChild size="sm" variant="outline" data-testid="claim-invoice-btn">
            <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ bill: billTo }}>
              <ReceiptText className="size-4" />
              ใบแจ้งหนี้ / วางบิล
            </Link>
          </Button>
        ) : (
          <p className="self-center text-xs text-muted" data-testid="claim-invoice-wait">พิมพ์ได้เมื่อสถานะพร้อมส่ง</p>
        )}
        <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => { updateJob(job.id, skipInvoice(job, billTo)); toast.success("เอาใบแจ้งหนี้ออกแล้ว ใบเคลมยังอยู่"); }}>
          <Trash2 className="size-4" />ลบใบแจ้งหนี้
        </Button>
      </span>
    </div>
  );
}

function ClaimQuoteBar({ job }: { job: Job }) {
  const updateJob = useGarage((s) => s.updateJob);
  if (!DOC_FEATURES_ON) return null;
  if (job.quoteHidden) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border px-3 py-2">
        <p className="text-sm text-muted">ไม่มีใบเสนอราคาในเอกสาร</p>
        <Button type="button" size="sm" variant="outline" onClick={() => { updateJob(job.id, showQuote(job)); toast.success("เพิ่มใบเสนอราคาแล้ว"); }}>
          <Plus className="size-4" />เพิ่มใบเสนอราคา
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-2/60 px-3 py-2">
      <p className="text-sm font-medium">ใบเสนอราคา</p>
      <span className="flex flex-wrap gap-2">
        <Button asChild size="sm" variant="outline">
          <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ doc: "quote" }}>
            <ReceiptText className="size-4" />เปิดใบเสนอราคา
          </Link>
        </Button>
        <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => { updateJob(job.id, hideQuote(job)); toast.success("เอาใบเสนอราคาออกแล้ว"); }}>
          <Trash2 className="size-4" />ลบใบเสนอราคา
        </Button>
      </span>
    </div>
  );
}

function DocExtras({ job }: { job: Job }) {
  const updateJob = useGarage((s) => s.updateJob);
  const invoices = job.extraInvoices ?? [];
  const quotes = job.extraQuotes ?? [];
  if (!DOC_FEATURES_ON || job.jobType !== "insurance") return null;
  return (
    <div className="grid gap-2">
      {quotes.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
          <span className="min-w-0 flex-1 font-medium">{row.title}</span>
          <Button asChild size="sm" variant="outline"><Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ doc: "quote", q: row.id }}>เปิด</Link></Button>
          <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => { updateJob(job.id, removeExtraQuote(job, row.id)); toast.success("ลบใบเสนอราคาแล้ว"); }}>ลบ</Button>
        </div>
      ))}
      {invoices.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
          <span className="min-w-0 flex-1 font-medium">{row.title}</span>
          <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => { updateJob(job.id, skipInvoice(job, `extra:${row.id}`)); toast.success("ลบใบแจ้งหนี้แล้ว"); }}>ลบ</Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => { updateJob(job.id, addExtraQuote(job)); toast.success("เพิ่มใบเสนอราคาอีกใบแล้ว"); }}><Plus className="size-4" />เพิ่มใบเสนอราคาอีกใบ</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => { updateJob(job.id, addExtraInvoice(job)); toast.success("เพิ่มใบแจ้งหนี้แล้ว"); }}><Plus className="size-4" />เพิ่มใบแจ้งหนี้</Button>
      </div>
    </div>
  );
}
