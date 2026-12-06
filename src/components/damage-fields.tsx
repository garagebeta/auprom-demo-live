import { SEV_CLASS } from "@/lib/severity";
import { Plus, Trash2 } from "lucide-react";
import { useId } from "react";
import { PhotoPicker } from "@/components/photo-picker";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DAMAGE_SEVERITIES, type Damage, type JobType } from "@/lib/types";
import { emptyDamage, type DamageDraft } from "@/lib/damage";
import { guessBillKind } from "@/lib/parts";
import { MAX_JOB_PHOTOS } from "@/lib/photos";
import { PhotoLimitNotice } from "@/components/photo-limit-notice";
import { usePhotoLimits } from "@/lib/use-photo-limits";
import { createId, cn } from "@/lib/utils";

// ERP 1.04: สีระดับเดียวกันทั้งแอป (เขียว/เหลือง/ส้ม/แดง) — ปุ่มมีตัวอักษรระดับเสมอ
const SEVERITY_TONE: Record<(typeof DAMAGE_SEVERITIES)[number], string> = SEV_CLASS;

export type DamageRow = DamageDraft & { id?: string };

export function DamageTable({
  rows,
  partOptions,
  jobType,
  notes,
  onNotes,
  onChange,
}: {
  rows: DamageRow[];
  partOptions: string[];
  jobType: JobType;
  notes: string;
  onNotes: (notes: string) => void;
  onChange: (rows: DamageRow[]) => void;
}) {
  const listId = useId();

  function patch(index: number, next: Partial<DamageRow>) {
    onChange(rows.map((row, i) => (i === index ? { ...row, ...next } : row)));
  }

  return (
    <div className="grid gap-2">
      <div className="damage-head text-xs text-muted">
        <span>#</span>
        <span>รายการความเสียหาย</span>
        <span className="damage-sev">ระดับ</span>
        <span className="damage-flags">ผู้จัด</span>
        <span />
      </div>
      {rows.length === 0 ? (
        <p className="rounded-lg bg-surface-2 px-3 py-3 text-sm text-muted">ยังไม่มีรายการ เพิ่มแถวในตารางได้</p>
      ) : (
        rows.map((row, index) => (
          <div key={row.id || index} className="damage-row">
            <span className="damage-idx tabular text-sm text-muted">{index + 1}</span>
            <Input
              className="damage-item h-10"
              value={row.area === "อื่นๆ" ? row.areaCustom : row.area}
              list={listId}
              placeholder="พิมพ์ เช่น กันชนหน้า"
              aria-label={`รายการความเสียหาย ${index + 1}`}
              onChange={(e) => patch(index, { area: e.target.value, areaCustom: "" })}
            />
            <div className="damage-sev flex gap-1">
              {DAMAGE_SEVERITIES.map((level) => (
                <button
                  key={level}
                  type="button"
                  aria-label={`ระดับ ${level}`}
                  aria-pressed={row.severity === level}
                  onClick={() => patch(index, { severity: level })}
                  className={cn(
                    "grid size-8 place-items-center rounded-md text-sm font-semibold shadow-border",
                    row.severity === level ? SEVERITY_TONE[level] : "bg-surface text-muted",
                  )}
                >
                  {level}
                </button>
              ))}
            </div>
            <div className="damage-flags flex flex-wrap items-center gap-3">
              {jobType === "cash" ? (
                <span className="kind-switch">
                  {(["labor", "part"] as const).map((kind) => {
                    const current = row.billKind === "labor" || row.billKind === "part" ? row.billKind : guessBillKind(row.area === "อื่นๆ" ? row.areaCustom : row.area);
                    return (
                      <button
                        key={kind}
                        type="button"
                        className={cn("kind-opt", kind === "part" && "kind-part", current === kind && "is-on")}
                        onClick={() => patch(index, { billKind: kind })}
                      >
                        {kind === "labor" ? "ค่าแรง" : "อะไหล่"}
                      </button>
                    );
                  })}
                </span>
              ) : null}
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={row.supplyShop}
                  onChange={(e) => patch(index, { supplyShop: e.target.checked })}
                />
                อู่จัด
              </label>
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={row.supplyInsurance}
                  onChange={(e) => patch(index, { supplyInsurance: e.target.checked })}
                />
                ประกันจัด
              </label>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="damage-del text-danger"
              aria-label={`ลบรายการ ${index + 1}`}
              onClick={() => onChange(rows.filter((_, i) => i !== index))}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        ))
      )}
      <datalist id={listId}>
        {partOptions.map((part) => (
          <option key={part} value={part} />
        ))}
      </datalist>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="justify-self-start"
        onClick={() => onChange([...rows, { ...emptyDamage(jobType), id: createId() }])}
      >
        <Plus className="size-4" />
        เพิ่มรายการ
      </Button>
      <Field label="หมายเหตุ">
        <Textarea
          value={notes}
          onChange={(e) => onNotes(e.target.value)}
          placeholder="ของมีค่าในรถ / คำขอพิเศษ / รอยที่ไม่รับซ่อม"
          rows={2}
        />
      </Field>
    </div>
  );
}

export function JobAlbum({
  photos,
  onChange,
}: {
  photos: string[];
  onChange: (photos: string[]) => void;
}) {
  const limits = usePhotoLimits();
  const cap = Math.min(MAX_JOB_PHOTOS, limits.damage);
  return (
    <div className="grid gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-medium">อัลบั้มรูปความเสียหาย</p>
        <p className="text-xs text-muted">
          {photos.length}/{limits.damage} รูป ต่อใบงาน
        </p>
      </div>
      <PhotoLimitNotice group="damage" used={photos.length} limit={limits.damage} />
      <PhotoPicker photos={photos} max={cap} onChange={onChange} />
    </div>
  );
}

export function damageAlbum(job: { album?: string[]; damages?: Array<{ photos?: string[] }> }): string[] {
  return [...(job.album ?? []), ...(job.damages ?? []).flatMap((row) => row.photos ?? [])].filter(Boolean);
}

export type { Damage };
