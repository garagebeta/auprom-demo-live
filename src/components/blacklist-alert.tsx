import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import type { BlacklistHit } from "@/lib/blacklist";

export function BlacklistAlert({
  hits,
  onClose,
}: {
  hits: BlacklistHit[];
  onClose: () => void;
}) {
  return (
    <Dialog open={hits.length > 0} onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="พบในแบล็คลิส" className="max-w-md">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-danger/12 text-danger">
            <ShieldAlert className="size-5" />
          </span>
          <p className="text-sm text-muted">
            คนนี้หรือรถคันนี้อยู่ในแบล็คลิสของอู่ — อ่านหมายเหตุก่อนรับงาน
          </p>
        </div>
        <ul className="mt-4 grid gap-2">
          {hits.map((hit) => (
            <li key={hit.id} className="rounded-xl bg-danger/12 p-3">
              <p className="font-medium">{hit.name || "ไม่ระบุชื่อ"}</p>
              <p className="mt-0.5 text-sm text-muted">
                {[hit.phone, hit.plate].filter(Boolean).join(" · ") || "—"}
              </p>
              {hit.reasons.length ? (
                <p className="mt-1 text-xs font-medium text-danger">ตรงกับ {hit.reasons.join(" · ")}</p>
              ) : null}
              {hit.notes ? <p className="mt-2 text-sm">{hit.notes}</p> : null}
            </li>
          ))}
        </ul>
        <Button type="button" className="mt-4 w-full" onClick={onClose}>
          ปิดหน้าต่าง
        </Button>
      </DialogContent>
    </Dialog>
  );
}
