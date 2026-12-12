/** กลุ่ม "เอกสาร" บนหน้าใบงาน: ใบรับรถ (แสดงเสมอ) + ใบแจ้งหนี้ (ตั้งแต่ "พร้อมส่ง") — พิมพ์/แชร์ซ้ำได้แม้ส่งรถแล้ว */
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { DOC_FEATURES_ON } from "@/lib/doc-features";
import { Check, ClipboardList, FileText, Pencil, Plus, Printer, ReceiptText, Share2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useInvoiceRows } from "@/components/invoice-reminder";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { invoiceReady, money2 } from "@/lib/print-docs";
import { useGarage } from "@/lib/store";
import type { Job } from "@/lib/types";
import { addExtraInvoice, addExtraQuote, hideQuote, removeExtraQuote, renameExtraInvoice, renameExtraQuote, showQuote, skipInvoice } from "@/lib/doc-actions";
import { JobDocEditor, type DocEdit } from "@/components/job-doc-editors";

export function JobDocGroup({ job }: { job: Job }) {
  return DOC_FEATURES_ON ? <JobDocGroupInner job={job} /> : null;
}

function JobDocGroupInner({ job }: { job: Job }) {
  const rows = useInvoiceRows(job);
  const ready = invoiceReady(job.status);
  const [edit, setEdit] = useState<DocEdit | null>(null);
  const updateJob = useGarage((s) => s.updateJob);
  const removeClaim = useGarage((s) => s.removeClaim);
  const addClaim = useGarage((s) => s.addClaim);
  function hideInvoice(value: string) {
    updateJob(job.id, skipInvoice(job, value));
    toast.success(value.startsWith("insurer:") ? "เอาใบแจ้งหนี้ออกแล้ว ใบเคลมยังอยู่" : "เอาใบแจ้งหนี้ออกจากรายการแล้ว");
  }
  function removeQuoteExtra(id: string) {
    updateJob(job.id, removeExtraQuote(job, id));
    toast.success("ลบใบเสนอราคาแล้ว");
  }
  return (
    <Card className="grid gap-2 p-3" data-testid="job-doc-group">
      <p className="flex items-center gap-2 font-display font-semibold"><FileText className="size-4" />เอกสาร</p>
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2" data-testid="doc-intake-row">
        <p className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium"><ClipboardList className="size-4" />ใบรับรถ + ข้อตกลง</p>
        <Button type="button" size="sm" variant="outline" data-testid="edit-intake" onClick={() => setEdit({ kind: "intake" })}>
          <Pencil className="size-4" />แก้ไข
        </Button>
        <Button asChild size="sm" variant="outline" data-testid="open-intake-print">
          <Link to="/print/intake/$jobId" params={{ jobId: job.id }}><Printer className="size-4" />พิมพ์</Link>
        </Button>
        <Button asChild size="sm" variant="outline" data-testid="share-intake">
          <Link to="/print/intake/$jobId" params={{ jobId: job.id }} search={{ share: 1 }}><Share2 className="size-4" />แชร์ PDF</Link>
        </Button>
      </div>
      {!job.quoteHidden ? (
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2" data-testid="doc-quote-row">
        <p className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium"><ReceiptText className="size-4" />ใบเสนอราคา</p>
        <Button type="button" size="sm" variant="outline" data-testid="edit-quote" onClick={() => setEdit({ kind: "quote" })}>
          <Pencil className="size-4" />แก้ไข
        </Button>
        <Button asChild size="sm" variant="outline" data-testid="open-quote-print">
          <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ doc: "quote" }}><Printer className="size-4" />พิมพ์</Link>
        </Button>
        <Button asChild size="sm" variant="outline" data-testid="share-quote">
          <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ doc: "quote", share: 1 }}><Share2 className="size-4" />แชร์ PDF</Link>
        </Button>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="ลบใบเสนอราคา" onClick={() => { updateJob(job.id, hideQuote(job)); toast.success("เอาใบเสนอราคาออกแล้ว"); }}><Trash2 className="size-4" /></Button>
      </div>
      ) : null}
      {(job.extraQuotes ?? []).map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2" data-testid="doc-quote-extra">
          <p className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium"><ReceiptText className="size-4" />{row.title}</p>
          <TitleEdit
            label={row.title}
            onSave={(title) => {
              updateJob(job.id, renameExtraQuote(job, row.id, title));
              toast.success("แก้ชื่อใบเสนอราคาแล้ว");
            }}
          />
          <Button type="button" size="sm" variant="outline" onClick={() => setEdit({ kind: "quote", quoteId: row.id })}>
            <Pencil className="size-4" />แก้ไข
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ doc: "quote", q: row.id }}><Printer className="size-4" />พิมพ์</Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ doc: "quote", q: row.id, share: 1 }}><Share2 className="size-4" />แชร์ PDF</Link>
          </Button>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="ลบใบเสนอราคานี้" onClick={() => removeQuoteExtra(row.id)}><Trash2 className="size-4" /></Button>
        </div>
      ))}
      {rows.map((r, i) => (
          <div key={r.value} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2" data-testid="doc-invoice-row">
            <p className="flex min-w-0 flex-1 items-center gap-2 text-sm">
              <ReceiptText className="size-4 shrink-0" />
              <span className="font-medium">ใบแจ้งหนี้</span>
            <span className="text-muted">{r.value.startsWith("extra:") ? r.label : r.bill.kind === "insurer" ? r.label.replace("บริษัทประกัน — ", "ประกัน ") : "ลูกค้า"} · {money2(r.bill.net)} บาท</span>
              {r.done ? <span className="flex items-center gap-0.5 text-xs text-ok"><Check className="size-3.5" />พิมพ์/แชร์แล้ว</span> : null}
            </p>
            {r.value.startsWith("extra:") ? (
              <TitleEdit
                label="ใบแจ้งหนี้"
                onSave={(title) => {
                  updateJob(job.id, renameExtraInvoice(job, r.value.slice("extra:".length), title));
                  toast.success("แก้ชื่อใบแจ้งหนี้แล้ว");
                }}
              />
            ) : null}
            {ready ? (
              <>
            <Button type="button" size="sm" variant="outline" onClick={() => setEdit({ kind: "invoice", billTo: r.value })}>
              <Pencil className="size-4" />แก้ไข
            </Button>
            <Button asChild size="sm" variant="outline" data-testid={i === 0 ? "open-invoice-print" : undefined}>
              <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ bill: r.value }}><Printer className="size-4" />พิมพ์</Link>
            </Button>
            <Button asChild size="sm" variant="outline" data-testid="share-invoice">
              <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ bill: r.value, share: 1 }}><Share2 className="size-4" />แชร์ PDF</Link>
            </Button>
              </>
            ) : <p className="text-xs text-muted">พิมพ์ได้เมื่อสถานะพร้อมส่ง</p>}
            <Button type="button" size="icon-sm" variant="ghost" aria-label="ลบใบนี้ออกจากรายการ" data-testid="hide-invoice" onClick={() => hideInvoice(r.value)}><Trash2 className="size-4" /></Button>
            {r.value.startsWith("insurer:") ? (
            <Button type="button" size="icon-sm" variant="ghost" aria-label="ลบใบเคลม" className="text-danger" onClick={() => { if (!window.confirm("ลบใบเคลมนี้ และใบแจ้งหนี้ของใบนี้?")) return; removeClaim(job.id, r.value.slice("insurer:".length)); toast.success("ลบใบเคลมและใบแจ้งหนี้แล้ว"); }}><Trash2 className="size-4" /></Button>
            ) : null}
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          {job.quoteHidden ? (
            <Button type="button" size="sm" variant="outline" onClick={() => { updateJob(job.id, showQuote(job)); toast.success("เพิ่มใบเสนอราคาแล้ว"); }}><Plus className="size-4" />เพิ่มใบเสนอราคา</Button>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => { updateJob(job.id, addExtraQuote(job)); toast.success("เพิ่มใบเสนอราคาอีกใบแล้ว"); }}><Plus className="size-4" />เพิ่มใบเสนอราคา</Button>
          )}
          <Button type="button" size="sm" variant="outline" data-testid="add-invoice" onClick={() => { updateJob(job.id, addExtraInvoice(job)); toast.success("เพิ่มใบแจ้งหนี้แล้ว"); }}><Plus className="size-4" />เพิ่มใบแจ้งหนี้</Button>
          {job.jobType === "insurance" ? <Button type="button" size="sm" variant="outline" onClick={() => { addClaim(job.id); toast.success("เพิ่มใบเคลมแล้ว ใบแจ้งหนี้ของใบนี้มาด้วย"); }}><Plus className="size-4" />เพิ่มใบเคลม</Button> : null}
        </div>
        {rows.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border px-3 py-2" data-testid="doc-invoice-all">
            <p className="min-w-0 flex-1 text-sm">
              <span className="font-medium">พิมพ์ทั้งหมด</span>
              <span className="text-muted"> · {rows.length} ใบแจ้งหนี้ คนละแผ่น</span>
            </p>
            <Button asChild size="sm" data-testid="open-invoice-print-all">
              <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ bill: "all" }}><Printer className="size-4" />พิมพ์ทั้งหมด</Link>
            </Button>
            <Button asChild size="sm" variant="outline" data-testid="share-invoice-all">
              <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ bill: "all", share: 1 }}><Share2 className="size-4" />แชร์ PDF</Link>
            </Button>
          </div>
        ) : null}
      {edit ? <JobDocEditor key={`${edit.kind}:${"quoteId" in edit ? edit.quoteId ?? "" : "billTo" in edit ? edit.billTo : ""}`} job={job} target={edit} onClose={() => setEdit(null)} /> : null}
    </Card>
  );
}

function TitleEdit({ label, onSave }: { label: string; onSave: (title: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(label);
  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" aria-label={`แก้ชื่อ${label}`} onClick={() => { setText(label); setOpen(true); }}>
        แก้ชื่อ
      </Button>
    );
  }
  return (
    <form
      className="flex min-w-48 flex-1 items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(text);
        setOpen(false);
      }}
    >
      <Input value={text} onChange={(event) => setText(event.target.value)} aria-label={`ชื่อ${label}`} />
      <Button type="submit" size="sm">บันทึก</Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>ยกเลิก</Button>
    </form>
  );
}
