import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { MAX_CONFIGURABLE_PHOTO_LIMIT } from "@/lib/photo-limits";
import { savePhotoLimits, usePhotoLimits } from "@/lib/use-photo-limits";

/** ตั้งจำนวนรูปสูงสุดต่อใบงาน — เจ้าของอู่เท่านั้นแก้ได้ (บทบาทอื่นเห็นค่าแต่แก้ไม่ได้) ; จำกัดเฉพาะการเพิ่ม ไม่ลบรูปเดิม */
export function PhotoLimitsCard() {
  const limits = usePhotoLimits();
  const [doc, setDoc] = useState(String(limits.doc));
  const [damage, setDamage] = useState(String(limits.damage));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setDoc(String(limits.doc));
    setDamage(String(limits.damage));
  }, [limits.doc, limits.damage]);

  async function save() {
    const d = Number(doc);
    const m = Number(damage);
    if (![d, m].every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_CONFIGURABLE_PHOTO_LIMIT)) {
      toast.error(`ใส่จำนวนเต็ม 1–${MAX_CONFIGURABLE_PHOTO_LIMIT}`);
      return;
    }
    setBusy(true);
    try {
      await savePhotoLimits(d, m);
      toast.success("บันทึกจำนวนรูปสูงสุดแล้ว");
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "บันทึกไม่ได้");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 grid gap-2 border-t border-border pt-3" data-testid="photo-limits">
      <p className="text-sm font-medium">จำนวนรูปสูงสุดต่อใบงาน</p>
      <p className="text-xs text-muted">
        นับต่อ "ใบงาน" (ไม่ใช่ต่อทะเบียน) · ถ้าเต็มแล้วจะเพิ่มรูปไม่ได้ แต่รูปที่มีอยู่แล้วไม่ถูกลบหรือซ่อน · เหลือ 5 รูปหรือน้อยกว่าจะมีข้อความเตือน
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="รูปเอกสาร (รวมรูปเอกสารอะไหล่)">
          <Input type="number" inputMode="numeric" min={1} max={MAX_CONFIGURABLE_PHOTO_LIMIT} value={doc} disabled={!limits.canEdit || busy} onChange={(e) => setDoc(e.target.value)} />
        </Field>
        <Field label="รูปความเสียหาย (ก่อน/หลังซ่อม)">
          <Input type="number" inputMode="numeric" min={1} max={MAX_CONFIGURABLE_PHOTO_LIMIT} value={damage} disabled={!limits.canEdit || busy} onChange={(e) => setDamage(e.target.value)} />
        </Field>
      </div>
      {limits.canEdit ? (
        <Button type="button" size="sm" className="justify-self-start" disabled={busy} onClick={() => void save()}>
          บันทึกจำนวนรูป
        </Button>
      ) : (
        <p className="text-xs text-muted">เฉพาะเจ้าของอู่เท่านั้นที่แก้ค่านี้ได้</p>
      )}
    </div>
  );
}
