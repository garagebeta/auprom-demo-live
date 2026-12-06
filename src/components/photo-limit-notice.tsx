import { AlertTriangle, Ban } from "lucide-react";
import { limitMessage, limitState, type PhotoGroup } from "@/lib/photo-limits";
import { cn } from "@/lib/utils";

/** เตือนเมื่อเหลือ ≤ 5 รูป และแจ้ง "ครบจำนวนแล้ว" เมื่อเต็ม (รูปเดิมไม่ถูกลบ/ซ่อน) */
export function PhotoLimitNotice({ group, used, limit, className }: { group: PhotoGroup; used: number; limit: number; className?: string }) {
  const state = limitState(used, limit);
  if (state.level === "ok") return null;
  const full = state.level === "full" || state.level === "over";
  const Icon = full ? Ban : AlertTriangle;
  return (
    <p
      role={full ? "alert" : "status"}
      data-photo-limit={state.level}
      className={cn("flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-xs", full ? "bg-danger/10 text-danger" : "bg-warn/15 text-warn", className)}
    >
      <Icon className="mt-0.5 size-3.5 shrink-0" />
      <span>{limitMessage(group, state)}</span>
    </p>
  );
}
