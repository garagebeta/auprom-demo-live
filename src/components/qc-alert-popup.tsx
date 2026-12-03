import { Link } from "@tanstack/react-router";
import { Bell, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { deriveQueueAlerts, qcWaitLabel } from "@/lib/alerts";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import { dismissQcPopup, qcPopupDismissed, qcPopupEventId } from "@/lib/qc-popup";
import { startPendingQc } from "@/lib/qc-start";
import { useGarage } from "@/lib/store";
import { Button } from "@/components/ui/button";

export function QcAlertPopup() {
  const jobs = useGarage((s) => s.jobs);
  const customers = useGarage((s) => s.customers);
  const shop = useGarage((s) => s.shop);
  const user = useCurrentUser();
  const accountId = user?.id || "shop";
  const [now, setNow] = useState(() => new Date());
  const [hidden, setHidden] = useState("");

  useEffect(() => {
    const tick = () => setNow(new Date());
    const id = window.setInterval(tick, 30000);
    const onVis = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const current = useMemo(() => {
    if (shop.showQcBell === false) return null;
    const rows = deriveQueueAlerts(jobs, customers, shop, now).filter((alert) => alert.kind === "qc_pending");
    return (
      rows.find((alert) => {
        const eventId = qcPopupEventId(alert.jobId, alert.enteredAt || "", Boolean(alert.overdue));
        return eventId !== hidden && !qcPopupDismissed(accountId, eventId);
      }) ?? null
    );
  }, [jobs, customers, shop, now, accountId, hidden]);

  if (!current) return null;
  const eventId = qcPopupEventId(current.jobId, current.enteredAt || "", Boolean(current.overdue));
  const wait = qcWaitLabel(current.minutes, Boolean(current.overdue));

  function close() {
    dismissQcPopup(accountId, eventId);
    setHidden(eventId);
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 px-3 pb-3 md:inset-x-auto md:top-4 md:right-4 md:bottom-auto md:w-[22rem] md:p-0">
      <section className="pointer-events-auto grid gap-3 rounded-2xl bg-surface p-4 shadow-border">
        <div className="flex items-start justify-between gap-2">
          <p className="flex items-center gap-2 font-display font-semibold">
            <Bell className="size-4" />
            รถรอตรวจ QC ก่อนส่งมอบ
          </p>
          <button type="button" className="flex size-9 items-center justify-center rounded-lg hover:bg-surface-2" aria-label="ปิดป็อปอัพ" onClick={close}>
            <X className="size-4" />
          </button>
        </div>
        <div className="grid gap-1 text-sm">
          <p className="font-medium">{current.jobNumber || "ใบงาน"} · <span className="plate">{current.plate}</span></p>
          <p>ผู้ตรวจ {current.inspector || "ยังไม่ระบุ"}</p>
          <p>เวลารอ {wait}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm" onClick={() => startPendingQc(current.jobId)}>
            <Link to="/jobs/$jobId" params={{ jobId: current.jobId }} hash="qc-start">เริ่มตรวจ</Link>
          </Button>
          <Button asChild size="sm" variant="secondary">
            <Link to="/jobs/$jobId" params={{ jobId: current.jobId }} hash="qc-check">เปิดใบงาน</Link>
          </Button>
          <Button size="sm" variant="ghost" onClick={close}>ปิด</Button>
        </div>
        <p className="text-xs text-muted">ปิดแล้วยังดูได้ที่กระดิ่ง · ยังส่งมอบไม่ได้จนกว่า QC ผ่าน</p>
      </section>
    </div>
  );
}
