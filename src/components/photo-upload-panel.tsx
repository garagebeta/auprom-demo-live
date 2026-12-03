import { cn } from "@/lib/utils";

export type PhotoUploadStatus = "wait" | "up" | "ok" | "fail";

export type PhotoUploadSlot = {
  key: string;
  preview: string;
  status: PhotoUploadStatus;
};

const STATUS_LABEL: Record<PhotoUploadStatus, string> = {
  wait: "รอ",
  up: "กำลังอัป",
  ok: "สำเร็จ",
  fail: "ล้มเหลว",
};

export function PhotoUploadPanel({
  slots,
  onRetry,
  onRetryRest,
}: {
  slots: PhotoUploadSlot[];
  onRetry?: (key: string) => void;
  onRetryRest?: () => void;
}) {
  if (slots.length === 0) return null;
  const done = slots.filter((slot) => slot.status === "ok" || slot.status === "fail").length;
  const ok = slots.filter((slot) => slot.status === "ok").length;
  const failed = slots.filter((slot) => slot.status === "fail").length;
  const running = slots.some((slot) => slot.status === "wait" || slot.status === "up");
  const pct = slots.length === 0 ? 0 : Math.round((done / slots.length) * 100);
  return (
    <div
      className={cn("grid gap-2 rounded-xl p-3", running ? "border-2 border-dashed border-accent" : failed ? "border-2 border-danger" : "border border-ok/40")}
      data-testid="photo-upload-progress"
      data-status={running ? "running" : failed ? "error" : "done"}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-display text-sm font-semibold">
          {running ? `กำลังอัปโหลด ${done}/${slots.length} รูป` : failed ? `อัปไม่ครบ ${ok}/${slots.length} รูป` : "อัปโหลดครบแล้ว"}
        </p>
        <span className="text-xs text-muted">{running ? pct : 100}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={running ? pct : 100}>
        <div className={cn("h-full transition-[width] duration-300", failed && !running ? "bg-danger" : "bg-primary")} style={{ width: `${running ? Math.max(pct, 8) : 100}%` }} />
      </div>
      <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6">
        {slots.map((slot, index) => (
          <li key={slot.key} className="grid gap-1" data-testid="photo-upload-slot" data-upload-status={slot.status}>
            <div className="relative aspect-square overflow-hidden rounded-lg bg-surface-2">
              {slot.preview ? <img src={slot.preview} alt="" className="size-full object-cover" /> : <span className="grid size-full place-items-center text-[10px] text-muted">ไฟล์</span>}
              <span
                className={cn(
                  "absolute bottom-1 left-1 rounded px-1.5 py-0.5 text-[10px] text-primary-foreground",
                  slot.status === "ok" ? "bg-primary" : slot.status === "fail" ? "bg-danger" : slot.status === "up" ? "bg-accent" : "bg-primary/70",
                )}
              >
                {STATUS_LABEL[slot.status]}
              </span>
            </div>
            {slot.status === "fail" && onRetry ? (
              <button type="button" className="text-xs font-medium text-accent" onClick={() => onRetry(slot.key)}>
                อัปใหม่รูป {index + 1}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {running ? <p className="text-xs text-muted">อย่าปิดหรือออกจากหน้านี้จนกว่าจะอัปโหลดครบ ใบงานจะถูกบันทึกครั้งเดียวตอนจบชุด</p> : null}
      {failed > 0 && !running ? (
        <div className="grid gap-2">
          <p className="text-sm text-danger">รูปที่สำเร็จถูกบันทึกแล้ว ไม่หาย เหลือเฉพาะรูปที่ล้มเหลว</p>
          {onRetryRest ? (
            <button type="button" className="justify-self-start text-sm font-medium text-accent" onClick={onRetryRest}>
              อัปต่อที่เหลือ {failed} รูป
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
