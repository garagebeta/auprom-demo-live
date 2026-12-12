/**
 * ลายเซ็นบนจอสัมผัส (วาดด้วยนิ้ว/ปากกา/เมาส์) → PNG
 * เก็บรูป + ชื่อ/บทบาทผู้เซ็น + เวลา + sha256 ของเนื้อหาเอกสาร ณ ตอนเซ็น (คำนวณที่ฐานข้อมูล)
 * ไม่ใช่ลายมือชื่ออิเล็กทรอนิกส์ที่รับรองโดยผู้ให้บริการออกใบรับรอง (CA)
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PenLine, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { acctSignaturesFn, acctSignFn } from "@/lib/acct/acct.functions";
import { errText } from "@/lib/acct/client";
import type { Signature } from "@/lib/acct/types";

export type SignTarget = { kind: "document" | "job_intake" | "job_handover"; id: string };

export const SIGN_NOTE = "ลายเซ็นบนจอนี้เป็นการบันทึกรูปลายเซ็น พร้อมชื่อ เวลา และค่า sha256 ของเนื้อหาตอนเซ็น — ไม่ใช่ลายมือชื่ออิเล็กทรอนิกส์ที่มีใบรับรอง (CA)";

export function SignatureCanvas({ onChange }: { onChange: (png: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);

  const setup = useCallback(() => {
    const c = ref.current;
    if (!c) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth;
    const h = c.clientHeight;
    c.width = Math.round(w * ratio);
    c.height = Math.round(h * ratio);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111";
    dirty.current = false;
    onChange(null);
  }, [onChange]);

  useEffect(() => {
    setup();
  }, [setup]);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <div className="grid gap-2">
      <canvas
        ref={ref}
        data-testid="sign-canvas"
        className="h-44 w-full touch-none rounded-lg border border-border bg-white"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          const ctx = e.currentTarget.getContext("2d");
          const p = pos(e);
          ctx?.beginPath();
          ctx?.moveTo(p.x, p.y);
          ctx?.lineTo(p.x + 0.1, p.y + 0.1);
          ctx?.stroke();
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext("2d");
          const p = pos(e);
          ctx?.lineTo(p.x, p.y);
          ctx?.stroke();
          dirty.current = true;
        }}
        onPointerUp={(e) => {
          drawing.current = false;
          if (dirty.current) onChange(e.currentTarget.toDataURL("image/png"));
        }}
        onPointerCancel={() => {
          drawing.current = false;
        }}
      />
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={setup}>
          <RotateCcw className="size-4" /> ล้าง
        </Button>
        <span className="text-xs text-muted">เซ็นในกรอบด้วยนิ้ว ปากกา หรือเมาส์</span>
      </div>
    </div>
  );
}

export function SignDialog({ target, open, onOpenChange, defaultRole = "customer", defaultName = "", onSigned }: {
  target: SignTarget;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  defaultRole?: "customer" | "staff";
  defaultName?: string;
  onSigned?: () => void;
}) {
  const [role, setRole] = useState<"customer" | "staff">(defaultRole);
  const [name, setName] = useState(defaultName);
  const [png, setPng] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setRole(defaultRole);
      setName(defaultName);
      setPng(null);
    }
  }, [open, defaultRole, defaultName]);

  async function save() {
    // ลายเซ็นไม่บังคับ ; วาดหรือพิมพ์ชื่ออย่างเดียวก็ได้ (ต้องมีอย่างน้อยหนึ่งอย่าง) ; ถ้าวาด ยังต้องใส่ชื่อเหมือนเดิม
    if (!png && !name.trim()) return toast.error("วาดลายเซ็นหรือพิมพ์ชื่อผู้เซ็น");
    if (!name.trim()) return toast.error("ใส่ชื่อผู้เซ็น");
    if (png && png.length > 400_000) return toast.error("รูปลายเซ็นใหญ่เกิน — กดล้างแล้วเซ็นใหม่");
    setBusy(true);
    try {
      await acctSignFn({ data: { targetKind: target.kind, targetId: target.id, signerRole: role, signerName: name.trim(), imageData: png ?? "" } });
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
        <div className="grid gap-3" data-testid="sign-dialog">
          <h2 className="font-display text-lg font-semibold">เซ็นเอกสาร</h2>
          <div className="grid grid-cols-2 gap-2">
            <Field label="ผู้เซ็น">
              <NativeSelect value={role} onChange={(e) => setRole(e.target.value as "customer" | "staff")} data-testid="sign-role">
                <option value="customer">ลูกค้า / ผู้รับมอบอำนาจ</option>
                <option value="staff">พนักงานอู่</option>
              </NativeSelect>
            </Field>
            <Field label="ชื่อผู้เซ็น">
              <Input value={name} onChange={(e) => setName(e.target.value)} data-testid="sign-name" />
            </Field>
          </div>
          <SignatureCanvas onChange={setPng} />
          <p className="text-xs text-muted">{SIGN_NOTE}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>ยกเลิก</Button>
            <Button type="button" disabled={busy || (!png && !name.trim())} onClick={() => void save()} data-testid="sign-save">
              <PenLine className="size-4" /> บันทึกลายเซ็น
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** แสดงลายเซ็นที่มี ; valid=false = เนื้อหาเปลี่ยนหลังเซ็น ต้องเซ็นใหม่ */
export function SignatureList({ signatures, compact = false }: { signatures: Signature[]; compact?: boolean }) {
  if (!signatures.length) return compact ? null : <p className="text-sm text-muted">ยังไม่มีลายเซ็น</p>;
  return (
    <div className="flex flex-wrap gap-3">
      {signatures.map((s) => (
        <div key={s.signatureId} className="grid w-44 gap-1 rounded-lg border border-border p-2 text-xs" data-testid="sign-item" data-valid={s.valid ? "1" : "0"}>
          {s.imageData ? <img src={s.imageData} alt={`ลายเซ็น ${s.signerName}`} className="h-16 w-full object-contain" /> : <p className="grid h-16 place-items-center text-muted">พิมพ์ชื่อ (ไม่ได้วาด)</p>}
          <b>{s.signerName}</b>
          <span className="text-muted">{s.signerRole === "customer" ? "ลูกค้า" : "พนักงาน"} · {new Date(s.signedAt).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}</span>
          {s.valid ? (
            <span className="text-ok">ตรงกับเนื้อหาปัจจุบัน</span>
          ) : (
            <span className="font-semibold text-danger">เนื้อหาเปลี่ยนหลังเซ็น — ต้องเซ็นใหม่</span>
          )}
          <span className="break-all font-mono text-[9px] text-muted">sha256 {s.contentHash.slice(0, 16)}…</span>
        </div>
      ))}
    </div>
  );
}

/** กล่องลายเซ็นของใบงาน (รับรถ/ส่งมอบ) */
export function JobSignBox({ target, title, customerName, canSign }: { target: SignTarget; title: string; customerName: string; canSign: boolean }) {
  const [sigs, setSigs] = useState<Signature[]>([]);
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<"customer" | "staff">("customer");
  const load = useCallback(() => {
    acctSignaturesFn({ data: { targetKind: target.kind, targetId: target.id } }).then(setSigs).catch(() => setSigs([]));
  }, [target.kind, target.id]);
  useEffect(load, [load]);
  return (
    <div className="grid gap-2" data-testid={`job-sign-${target.kind}`}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-sm">{title}</b>
        {canSign ? (
          <>
            <Button type="button" size="sm" variant="secondary" onClick={() => { setRole("customer"); setOpen(true); }}>ลูกค้าเซ็น</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => { setRole("staff"); setOpen(true); }}>พนักงานเซ็น</Button>
          </>
        ) : null}
      </div>
      <SignatureList signatures={sigs} />
      <SignDialog target={target} open={open} onOpenChange={setOpen} defaultRole={role} defaultName={role === "customer" ? customerName : ""} onSigned={load} />
    </div>
  );
}
