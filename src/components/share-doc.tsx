/** แชร์เอกสาร (ใบรับรถ / ใบแจ้งหนี้) เป็นไฟล์ PDF (ERP 1.04) + ข้อความสรุปสำหรับคัดลอก */
import { Copy, FileDown, Loader2, Send, Share2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { downloadBlob, sharePdfFile } from "@/lib/doc-pdf";
import { toast } from "sonner";
import { thaiDateTime } from "@/components/print-sheet";
import { Button } from "@/components/ui/button";
import { defaultInvoiceNo, docCustomerName, money2, savedInvoiceDoc, shopDocs, type invoiceTargets } from "@/lib/print-docs";
import { jobClaims } from "@/lib/claims";
import type { Customer, Job, ShopInfo } from "@/lib/types";

export type ShareData = { title: string; text: string; url: string };
type Target = ReturnType<typeof invoiceTargets>[number];

function plus30(iso: string): string {
  const d = new Date(`${iso}T12:00:00+07:00`);
  d.setDate(d.getDate() + 30);
  return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
}

export function invoiceShareData(job: Job, target: Target, shop: ShopInfo): ShareData {
  const saved = savedInvoiceDoc(job, target.value);
  const docNo = saved?.docNo || defaultInvoiceNo(job, target.value);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
  const due = saved?.dueAt || plus30(saved?.issuedAt || today);
  const claim = target.bill.claim;
  const who = target.bill.kind === "insurer"
    ? `${claim?.insuranceCompany || job.insuranceCompany || "บริษัทประกัน"}${claim?.claimNumber ? ` (เลขเคลม ${claim.claimNumber})` : ""}`
    : "ลูกค้า";
  const banks = shopDocs(shop).bankAccounts.split("\n").map((s) => s.trim()).filter(Boolean).join(" / ");
  const text = [
    `ใบแจ้งหนี้ / ใบวางบิล ${docNo}`,
    shop.name,
    `ทะเบียน ${job.plate} · ใบงาน ${job.jobNumber}`,
    `วางบิล: ${who}`,
    `ยอดสุทธิ ${money2(target.bill.net)} บาท`,
    `ครบกำหนดชำระ ${thaiDateTime(due)}`,
    banks ? `ชำระโดยโอน: ${banks}` : "",
  ].filter(Boolean).join("\n");
  const url = `${window.location.origin}/print/invoice/${job.id}?bill=${encodeURIComponent(target.value)}`;
  return { title: `ใบแจ้งหนี้ ${docNo} ${job.plate}`, text, url };
}

export function intakeShareData(job: Job, customer: Customer | undefined, shop: ShopInfo): ShareData {
  const claims = jobClaims(job);
  const name = docCustomerName(customer?.name, claims).name;
  const ins = claims.map((c, i) => `${c.insuranceCompany || (i === 0 ? job.insuranceCompany : "")}${c.claimNumber ? ` · เลขเคลม ${c.claimNumber}` : ""}`).filter((s) => s.trim());
  const text = [
    `ใบรับรถ ${job.jobNumber}`,
    shop.name,
    `ทะเบียน ${job.plate} · ${[job.brand, job.model].filter(Boolean).join(" ")}`,
    name ? `ลูกค้า ${name}` : "",
    `วันที่รับรถ ${thaiDateTime(job.receivedAt || job.createdAt)}`,
    job.jobType === "insurance" && ins.length ? `ประกัน ${ins.join(" / ")}` : "",
    shop.phone ? `ติดต่ออู่ ${shop.phone}` : "",
  ].filter(Boolean).join("\n");
  return { title: `ใบรับรถ ${job.jobNumber} ${job.plate}`, text, url: `${window.location.origin}/print/intake/${job.id}` };
}

/**
 * ปุ่ม "แชร์ PDF" (ERP 1.04): สร้างไฟล์ PDF ของเอกสารบนหน้านี้ในเครื่อง แล้วส่งเป็นไฟล์
 * มือถือ → แผ่นแชร์ของระบบ (เลือก LINE ได้) · เครื่องที่แชร์ไฟล์ไม่ได้ → ดาวน์โหลด PDF
 * autoPrepare: เตรียมไฟล์ไว้ก่อน (เปิดมาจากปุ่มแชร์บนหน้าใบงาน) เพื่อให้กดแล้วแชร์ได้ทันที
 */
export function PdfShareButton({ makePdf, onBefore, fileName, title, docKey, getText, onShared, autoPrepare, testId = "share-btn" }: {
  makePdf: () => Promise<Blob>;
  /** เรียกตอนกดแชร์ (เช่น บันทึกหัวเอกสารลงใบงาน) */
  onBefore?: () => void;
  fileName: string;
  title: string;
  /** ค่าที่เปลี่ยนเมื่อเนื้อหาเอกสารเปลี่ยน — ไฟล์ที่เตรียมไว้จะถูกสร้างใหม่ */
  docKey: string;
  getText: () => ShareData;
  onShared?: (how: "share" | "copy" | "line" | "download") => void;
  autoPrepare?: boolean;
  testId?: string;
}) {
  const [state, setState] = useState<"idle" | "making" | "ready" | "error">("idle");
  const [sheet, setSheet] = useState<null | "tap" | "fallback">(null);
  const [errorText, setErrorText] = useState("");
  const cache = useRef<{ key: string; blob: Blob } | null>(null);
  const making = useRef<{ key: string; p: Promise<Blob> } | null>(null);

  const prepare = useCallback(async (): Promise<Blob> => {
    if (cache.current?.key === docKey) return cache.current.blob;
    if (making.current?.key === docKey) return making.current.p;
    const key = docKey;
    setState("making");
    const p = makePdf();
    making.current = { key, p };
    try {
      const blob = await p;
      cache.current = { key, blob };
      setState("ready");
      (window as Window & { __lastPdf?: { size: number; name: string } }).__lastPdf = { size: blob.size, name: fileName };
      return blob;
    } catch (e) {
      setState("error");
      setErrorText((e as Error)?.message || "สร้าง PDF ไม่สำเร็จ");
      throw e;
    } finally {
      if (making.current?.key === key) making.current = null;
    }
  }, [docKey, makePdf, fileName]);

  useEffect(() => {
    if (cache.current && cache.current.key !== docKey) { cache.current = null; setState("idle"); }
    if (!autoPrepare) return;
    const t = window.setTimeout(() => { void prepare().catch(() => {}); }, 600);
    return () => window.clearTimeout(t);
  }, [autoPrepare, docKey, prepare]);

  async function send(blob: Blob) {
    try {
      const how = await sharePdfFile(blob, fileName, title);
      setSheet(null);
      if (how === "share") { onShared?.("share"); toast.success("ส่งไฟล์ PDF แล้ว"); }
      else if (how === "download") { onShared?.("download"); setSheet("fallback"); }
    } catch (e) {
      // เบราว์เซอร์ต้องการให้กดอีกครั้ง (ใช้เวลาสร้างไฟล์นานเกินช่วงที่นับว่ากด)
      if ((e as Error)?.name === "NotAllowedError") setSheet("tap");
      else { setErrorText((e as Error)?.message || "ส่งไฟล์ไม่สำเร็จ"); setSheet("fallback"); }
    }
  }
  async function go() {
    onBefore?.();
    try {
      const blob = await prepare();
      await send(blob);
    } catch {
      setSheet("fallback");
    }
  }
  async function copy() {
    const data = getText();
    try {
      await navigator.clipboard.writeText(`${data.text}\n${data.url}`);
      onShared?.("copy");
      toast.success("คัดลอกข้อความแล้ว");
    } catch {
      toast.error("คัดลอกไม่ได้ — กดค้างที่ข้อความแล้วคัดลอกเอง");
    }
  }
  const busy = state === "making";
  return (
    <>
      <Button type="button" variant="secondary" data-testid={testId} data-pdf-state={state} disabled={busy && !autoPrepare} onClick={() => void go()}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Share2 className="size-4" />} {busy ? "กำลังสร้าง PDF…" : "แชร์ PDF"}
      </Button>
      {sheet && typeof document !== "undefined" ? createPortal(
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/35 p-3 sm:items-center" role="dialog" aria-modal="true" data-testid={sheet === "tap" ? "share-tap" : "share-fallback"}>
          <section className="grid w-full max-w-md gap-3 rounded-2xl bg-surface p-4 shadow-border">
            <div className="flex items-start justify-between gap-2">
              <p className="font-display font-semibold break-words">{title}</p>
              <button type="button" className="flex size-9 items-center justify-center rounded-lg hover:bg-surface-2" aria-label="ปิด" onClick={() => setSheet(null)}>
                <X className="size-4" />
              </button>
            </div>
            {sheet === "tap" ? (
              <>
                <p className="text-sm">ไฟล์ PDF พร้อมแล้ว กดปุ่มด้านล่างเพื่อเลือก LINE หรือแอปอื่น</p>
                <Button type="button" size="lg" className="bg-[#06c755] text-white" data-testid="share-send" onClick={() => cache.current && void send(cache.current.blob)}>
                  <Send className="size-4" /> ส่งไฟล์ PDF
                </Button>
              </>
            ) : (
              <>
                <p className="text-sm" data-testid="share-fallback-text">
                  {errorText ? `ส่งไฟล์ตรงไม่ได้: ${errorText}` : "เครื่องนี้ส่งไฟล์ตรงเข้าแอปไม่ได้ จึงดาวน์โหลดไฟล์ PDF ให้แล้ว แนบไฟล์นี้ใน LINE ได้เลย"}
                </p>
                <div className="flex flex-wrap gap-2">
                  {cache.current ? (
                    <Button type="button" size="sm" data-testid="share-download" onClick={() => cache.current && downloadBlob(cache.current.blob, fileName)}>
                      <FileDown className="size-4" /> ดาวน์โหลด PDF อีกครั้ง
                    </Button>
                  ) : null}
                  <Button type="button" size="sm" variant="outline" data-testid="share-copy" onClick={() => void copy()}>
                    <Copy className="size-4" /> คัดลอกข้อความสรุป
                  </Button>
                </div>
                <p className="text-[11px] text-subtle">ไฟล์สร้างในเครื่องนี้ ไม่ได้อัปโหลดขึ้นระบบ</p>
              </>
            )}
          </section>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
