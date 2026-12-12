/** ส่วนประกอบร่วมของเอกสารพิมพ์ A4 (ใบรับรถ / ใบแจ้งหนี้-ใบวางบิล) */
import { Link } from "@tanstack/react-router";
import { ChevronLeft, FileDown, Printer } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { shopDocs } from "@/lib/print-docs";
import type { ShopInfo } from "@/lib/types";

export function printNow(fileTitle: string, beforePrint?: () => void) {
  beforePrint?.();
  const previous = document.title;
  document.title = fileTitle;
  window.addEventListener("afterprint", () => { document.title = previous; }, { once: true });
  window.setTimeout(() => window.print(), 50);
}

export function PrintToolbar({ jobId, title, fileTitle, onBeforePrint, actions, children }: { jobId: string; title: string; fileTitle: string; onBeforePrint?: () => void; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="no-print grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" size="icon-sm" aria-label="กลับใบงาน">
          <Link to="/jobs/$jobId" params={{ jobId }}><ChevronLeft className="size-5" /></Link>
        </Button>
        <h1 className="font-display text-2xl font-semibold">{title}</h1>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button type="button" variant="secondary" data-testid="print-btn" onClick={() => printNow(fileTitle, onBeforePrint)}>
            <Printer className="size-4" /> พิมพ์
          </Button>
          {actions}
          <Button type="button" data-testid="pdf-btn" onClick={() => printNow(fileTitle, onBeforePrint)}>
            <FileDown className="size-4" /> บันทึก PDF
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted">กด "บันทึก PDF" แล้วเลือกปลายทาง "บันทึกเป็น PDF" (Save as PDF) · กระดาษ A4 · ข้อมูลที่แก้ด้านล่างจะบันทึกลงใบงานเมื่อกดบันทึกหรือพิมพ์</p>
      {children}
    </div>
  );
}

/** วัดความกว้างจอแล้วย่อทั้งแผ่น A4 ให้พอดี โดยไม่จัดตัวอักษรใหม่คนละแบบกับตอนพิมพ์ */
export function FitSheets() {
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root = mark.current?.closest<HTMLElement>(".print-docs-root");
    if (!root) return;
    let last = -1;
    const sheets = () => [...root.querySelectorAll<HTMLElement>(".print-sheet")];
    const apply = () => {
      const list = sheets();
      const first = list[0];
      if (!first) return;
      const applied = Number(first.dataset.fitScale) || 1;
      const natural = first.getBoundingClientRect().width / applied;
      if (natural < 8) return;
      const next = Math.round(Math.min(1, root.clientWidth / natural) * 1000) / 1000;
      if (Math.abs(next - last) < 0.004) return;
      last = next;
      for (const el of list) {
        const prev = Number(el.dataset.fitScale) || 1;
        const h = el.getBoundingClientRect().height / prev;
        el.dataset.fitScale = String(next);
        if (next < 0.995) {
          el.style.transform = `scale(${next})`;
          el.style.transformOrigin = "top center";
          el.style.marginBottom = `${(next - 1) * h}px`;
        } else {
          el.style.transform = "";
          el.style.marginBottom = "";
        }
      }
    };
    const clear = () => {
      last = -1;
      for (const el of sheets()) {
        el.style.transform = "";
        el.style.marginBottom = "";
        delete el.dataset.fitScale;
      }
    };
    apply();
    const ro = new ResizeObserver(() => apply());
    ro.observe(root);
    window.addEventListener("resize", apply);
    window.addEventListener("beforeprint", clear);
    window.addEventListener("afterprint", apply);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", apply);
      window.removeEventListener("beforeprint", clear);
      window.removeEventListener("afterprint", apply);
    };
  }, []);
  return <span ref={mark} hidden />;
}

export function ShopHead({ shop, title, subtitle, right }: { shop: ShopInfo; title: string; subtitle?: string; right: ReactNode }) {
  const d = shopDocs(shop);
  const contact = [shop.phone ? `โทร ${shop.phone}` : "", d.lineId ? `LINE ${d.lineId}` : "", d.email ? `อีเมล ${d.email}` : ""].filter(Boolean).join("  ·  ");
  return (
    <div className="pd-head">
      <div className="pd-shop">
        <p className="pd-shop-name">{shop.name}</p>
        {shop.address ? <p>{shop.address}</p> : null}
        {contact ? <p>{contact}</p> : null}
        {d.taxId ? <p>เลขประจำตัวผู้เสียภาษี {d.taxId}{d.branch ? ` · ${d.branch}` : ""}</p> : null}
      </div>
      <div className="pd-title">
        <p className="pd-title-main">{title}</p>
        {subtitle ? <p className="pd-title-sub">{subtitle}</p> : null}
        <div className="pd-title-meta">{right}</div>
      </div>
    </div>
  );
}

export function KV({ k, v, wide }: { k: string; v?: ReactNode; wide?: boolean }) {
  const empty = v === undefined || v === null || v === "" || v === "—";
  return (
    <div className={wide ? "pd-kv pd-kv-wide" : "pd-kv"}>
      <span className="pd-k">{k}</span>
      <span className={empty ? "pd-v pd-v-blank" : "pd-v"}>{empty ? "" : v}</span>
    </div>
  );
}

export function SignBox({ role, name, dated = true, edit = false, onEdit }: { role: string; name?: string; dated?: boolean; edit?: boolean; onEdit?: (value: string) => void }) {
  const shown = name?.trim() || "";
  return (
    <div className="pd-sign">
      <div className="pd-sign-line" />
      {edit ? (
        <input className="pd-sign-input" value={shown} placeholder="พิมพ์ชื่อ" aria-label={role} onChange={(event) => onEdit?.(event.target.value)} />
      ) : (
        <p className="pd-sign-name">{shown ? `( ${shown} )` : "(..............)"}</p>
      )}
      <p className="pd-sign-role">{role}</p>
      {dated ? <p className="pd-sign-date">วันที่ ......../......../............</p> : null}
    </div>
  );
}

/** ช่องว่างสำหรับตราประทับบริษัท ไม่พิมพ์โลโก้ให้ */
export function StampBox() {
  return (
    <div className="pd-stamp" aria-label="ตราประทับบริษัท">
      <span>ตราประทับ<br />บริษัท</span>
    </div>
  );
}

/** จุดเซ็นมาตรฐานทุกใบ: วันที่มุมขวาบนวันเดียวกัน, ผู้บริหารซ้ายบน, ผู้จัดการขวาบน, ผู้รับผิดชอบซ้ายล่าง, ลูกค้าขวาล่าง, ตราอยู่กลาง */
export function SignGrid({ date, owner = "", customer, onOwner }: { date: string; owner?: string; customer?: string; onOwner?: (name: string) => void }) {
  return (
    <div className="pd-signgrid">
      <p className="pd-signgrid-date">วันที่ <b>{date || "—"}</b></p>
      <div className="pd-sg-exec"><SignBox role="ผู้บริหาร" dated={false} /></div>
      <StampBox />
      <div className="pd-sg-mgr"><SignBox role="ผู้จัดการ" dated={false} /></div>
      <div className="pd-sg-owner"><SignBox role="ผู้รับผิดชอบเอกสาร" name={owner} dated={false} edit onEdit={onOwner} /></div>
      <div className="pd-sg-cust"><SignBox role="ลูกค้า / ผู้รับมอบอำนาจ" name={customer} dated={false} /></div>
    </div>
  );
}

/** ข้อความที่พนักงานกรอก ถ้าว่างพิมพ์เส้นประให้เขียนมือ */
export function WriteLines({ text, lines = 2 }: { text?: string; lines?: number }) {
  if (text && text.trim()) return <p className="pd-text">{text}</p>;
  return <div className="pd-writelines" aria-hidden>{Array.from({ length: lines }, (_, i) => <span key={i} />)}</div>;
}

export function thaiDateTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00+07:00` : iso);
  if (Number.isNaN(d.getTime())) return "";
  const day = d.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric" });
  if (iso.length === 10) return day;
  const time = d.toLocaleTimeString("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" });
  return `${day} ${time} น.`;
}
