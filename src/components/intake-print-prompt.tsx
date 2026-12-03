import { Link } from "@tanstack/react-router";
import { DOC_FEATURES_ON } from "@/lib/doc-features";
import { ClipboardSignature, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { clearIntakePrompt, readIntakePrompt, subscribeIntakePrompt, type IntakePromptReason } from "@/lib/intake-prompt";

const REASON_TEXT: Record<IntakePromptReason, string> = {
  created: "เพิ่งเปิดใบงานใหม่ พิมพ์ใบรับรถให้ลูกค้าเซ็นก่อนรับกุญแจ",
  emcs: "กรอกจาก EMCS เสร็จแล้ว ข้อมูลรถ/ประกัน/สภาพรถลงใบรับรถให้แล้ว พิมพ์ให้ลูกค้าเซ็นได้เลย",
};

/** แถบเด่นบนหน้าใบงาน: โผล่หลังสร้างใบงาน/วาง EMCS สำเร็จ ปิดได้ (ปุ่มพิมพ์ซ้ำยังอยู่ที่หัวใบงาน) */
export function IntakePrintPrompt({ jobId }: { jobId: string }) {
  return DOC_FEATURES_ON ? <IntakePrintPromptInner jobId={jobId} /> : null;
}

function IntakePrintPromptInner({ jobId }: { jobId: string }) {
  const [reason, setReason] = useState<IntakePromptReason | null>(null);
  useEffect(() => {
    const sync = () => setReason(readIntakePrompt(jobId));
    sync();
    return subscribeIntakePrompt(sync);
  }, [jobId]);
  if (!reason) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-warn bg-warn/10 px-4 py-3" data-testid="intake-print-prompt">
      <ClipboardSignature className="size-7 shrink-0 text-warn" />
      <div className="min-w-0 flex-1">
        <p className="font-display text-lg font-semibold">พิมพ์ใบรับรถให้ลูกค้าเซ็น</p>
        <p className="text-sm text-muted">{REASON_TEXT[reason]}</p>
      </div>
      <Button asChild size="lg" data-testid="intake-print-prompt-btn" onClick={() => clearIntakePrompt(jobId)}>
        <Link to="/print/intake/$jobId" params={{ jobId }}>
          <ClipboardSignature className="size-5" />
          พิมพ์ใบรับรถ (ให้ลูกค้าเซ็น)
        </Link>
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="ไว้ทีหลัง" title="ไว้ทีหลัง (พิมพ์ซ้ำได้ที่ปุ่ม ใบรับรถ ด้านบน)" onClick={() => clearIntakePrompt(jobId)}>
        <X className="size-4" />
      </Button>
    </div>
  );
}
