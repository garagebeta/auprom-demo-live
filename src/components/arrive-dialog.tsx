import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DateField } from "@/components/date-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { formatDate, todayIso } from "@/lib/format";
import { useGarage } from "@/lib/store";
import type { Job } from "@/lib/types";

export function ArriveDialog({
  job,
  open,
  onClose,
}: {
  job: Job | null;
  open: boolean;
  onClose: () => void;
}) {
  const updateJob = useGarage((s) => s.updateJob);
  const [day, setDay] = useState("");

  useEffect(() => {
    if (!open || !job) return;
    setDay(job.promisedAt || todayIso());
  }, [open, job]);

  function confirm() {
    if (!job) return;
    if (!day) {
      toast.error("ใส่วันนัดส่งรถ");
      return;
    }
    updateJob(job.id, {
      status: "received",
      receivedAt: job.status === "queued" || !job.receivedAt ? new Date().toISOString() : job.receivedAt,
      promisedAt: day,
    });
    toast.success(`รับรถเข้าอู่แล้ว · นัดส่ง ${formatDate(day)}`);
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent title="รถเข้าจอดแล้ว" className="w-[min(calc(100%-1.5rem),24rem)]">
        {job ? (
          <div className="grid gap-4">
            <p className="text-sm text-muted">
              {job.plate} เข้าอู่แล้ว ใส่วันที่นัดส่งรถ
            </p>
            <DateField label="วันนัดส่งรถ" value={day} onChange={setDay} required />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                ยกเลิก
              </Button>
              <Button type="button" onClick={confirm}>
                บันทึกรับรถ
              </Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
