import { Link } from "@tanstack/react-router";
import { Banknote, Bell, Check, Copy, MessageCircle, Phone, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArriveDialog } from "@/components/arrive-dialog";
import { Button } from "@/components/ui/button";
import {
  copyText,
  deriveQueueAlerts,
  fireBrowserNotify,
  isPayoutKind,
  lineShareUrl,
  payoutReminderText,
  qcWaitLabel,
  queueReminderText,
  visibleAlerts,
  type QueueAlert,
} from "@/lib/alerts";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import { jobClaims, patchClaimStatus } from "@/lib/claims";
import { qcNotifySeen, rememberQcNotify } from "@/lib/qc-popup";
import { startPendingQc } from "@/lib/qc-start";
import { customerOf, useGarage } from "@/lib/store";
import { cn } from "@/lib/utils";

const notifiedKeys = new Set<string>();

export function QueueAlerts({ compact }: { compact?: boolean }) {
  const jobs = useGarage((s) => s.jobs);
  const customers = useGarage((s) => s.customers);
  const shop = useGarage((s) => s.shop);
  const setJobStatus = useGarage((s) => s.setJobStatus);
  const updateClaim = useGarage((s) => s.updateClaim);
  const dismissAlert = useGarage((s) => s.dismissAlert);
  const user = useCurrentUser();
  const accountId = user?.id || "shop";
  const [now, setNow] = useState(() => new Date());
  const [open, setOpen] = useState(false);
  const [arriveId, setArriveId] = useState("");
  const [inspector, setInspector] = useState("all");
  const wrapRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const alerts = useMemo(
    () => visibleAlerts(deriveQueueAlerts(jobs, customers, shop, now), shop.dismissedAlerts ?? []),
    [jobs, customers, shop, now],
  );
  const qcAlerts = useMemo(() => alerts.filter((alert) => alert.kind === "qc_pending"), [alerts]);
  const queueAlerts = useMemo(() => alerts.filter((alert) => alert.kind !== "qc_pending"), [alerts]);
  const inspectorChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const alert of qcAlerts) {
      const name = alert.inspector || "";
      if (!name) continue;
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    return [...counts.entries()];
  }, [qcAlerts]);
  const shownQc = inspector === "all" ? qcAlerts : qcAlerts.filter((alert) => alert.inspector === inspector);
  const urgent = useMemo(() => queueAlerts.filter((a) => a.urgent), [queueAlerts]);
  const urgentSig = urgent.map((a) => a.key).join("|");
  const qcSig = qcAlerts.map((a) => a.key).join("|");

  useEffect(() => {
    const fresh = urgent.filter((a) => !notifiedKeys.has(a.key));
    if (fresh.length === 0) return;
    for (const a of fresh) notifiedKeys.add(a.key);
    const first = fresh[0];
    const payOnly = fresh.every((a) => isPayoutKind(a.kind));
    const summary =
      fresh.length === 1
        ? `${first.title} · ${first.plate}`
        : payOnly
          ? `นัดรับเงินประกัน ${fresh.length} ใบที่ต้องดู`
          : `มีรายการ ${fresh.length} ที่ต้องดู`;
    toast.warning(summary);
    if (shop.browserNotify) {
      fireBrowserNotify(payOnly ? "อู่พร้อม · นัดรับเงินประกัน" : "อู่พร้อม · แจ้งเตือน", summary, first.key);
    }
  }, [urgent, urgentSig, shop.browserNotify]);

  useEffect(() => {
    const fresh = qcAlerts.filter((alert) => !qcNotifySeen(accountId, alert.key));
    if (fresh.length === 0) return;
    for (const alert of fresh) rememberQcNotify(accountId, alert.key);
    if (!shop.browserNotify) return;
    const first = fresh[0];
    const body = fresh.length === 1 ? `${first.jobNumber || ""} ${first.plate}`.trim() : `งานรอ QC ${fresh.length} ใบ`;
    fireBrowserNotify("แจ้งเตือน QC ก่อนส่งมอบ", body, first.key);
  }, [qcAlerts, qcSig, accountId, shop.browserNotify]);

  async function copyReminder(jobId: string, kind: (typeof alerts)[number]["kind"], claimId?: string) {
    const job = jobs.find((j) => j.id === jobId);
    if (!job) return;
    const claim = claimId ? jobClaims(job).find((c) => c.id === claimId) : undefined;
    const text = claim ? payoutReminderText(shop, job, claim) : queueReminderText(shop, job, customerOf(job, customers), kind);
    const ok = await copyText(text);
    toast.success(ok ? "คัดลอกข้อความแล้ว" : text);
  }

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex items-center rounded-lg text-muted transition-colors duration-[var(--motion-quick)] hover:bg-surface-2 hover:text-foreground",
          compact ? "size-11 justify-center" : "h-9 gap-1.5 px-2 text-xs font-medium",
        )}
        aria-label="แจ้งเตือน"
        aria-expanded={open}
      >
        <span className="relative">
          <Bell className={cn("size-4", urgent.length + qcAlerts.length > 0 && "text-danger")} />
          {urgent.length + qcAlerts.length > 0 ? (
            <span className="absolute -top-1.5 -right-1.5 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-xs leading-4 font-semibold text-primary-foreground">
              {urgent.length + qcAlerts.length > 9 ? "9+" : urgent.length + qcAlerts.length}
            </span>
          ) : null}
        </span>
        {compact ? null : <span>แจ้งเตือน</span>}
      </button>

      {open ? (
        <div
          className={cn(
            "z-40 overflow-hidden rounded-xl bg-surface shadow-border",
            compact
              ? "fixed top-14 right-3 z-50 w-[min(calc(100vw-1.5rem),26rem)]"
              : "absolute bottom-0 left-full z-50 ml-3 w-[26rem]",
          )}
        >
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <p className="text-sm font-medium">แจ้งเตือนอัตโนมัติ</p>
            <Link
              to="/settings"
              className="text-xs font-medium text-accent"
              onClick={() => setOpen(false)}
            >
              ตั้งค่า
            </Link>
          </div>
          {alerts.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted">ยังไม่มีคิวหรือนัดรับเงินที่ต้องเตือน</p>
          ) : (
            <div className="max-h-[70vh] overflow-y-auto">
              {qcAlerts.length > 0 ? (
                <section className="border-b border-border px-3 py-2">
                  <p className="text-sm font-medium">แจ้งเตือน QC ก่อนส่งมอบ</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      className={cn("rounded-full px-2.5 py-1 text-xs", inspector === "all" ? "bg-primary text-primary-foreground" : "bg-surface-2")}
                      onClick={() => setInspector("all")}
                    >
                      ทั้งหมด {qcAlerts.length}
                    </button>
                    {inspectorChips.map(([name, count]) => (
                      <button
                        key={name}
                        type="button"
                        className={cn("rounded-full px-2.5 py-1 text-xs", inspector === name ? "bg-primary text-primary-foreground" : "bg-surface-2")}
                        onClick={() => setInspector(name)}
                      >
                        {name} {count}
                      </button>
                    ))}
                  </div>
                  <ul>
                    {shownQc.map((alert) => (
                      <QcAlertRow
                        key={alert.key}
                        alert={alert}
                        onOpen={() => setOpen(false)}
                        onStart={() => {
                          startPendingQc(alert.jobId);
                          setOpen(false);
                        }}
                      />
                    ))}
                  </ul>
                </section>
              ) : null}
              <ul>
              {queueAlerts.map((alert) => {
                const job = jobs.find((j) => j.id === alert.jobId);
                const customer = job ? customerOf(job, customers) : undefined;
                const claim = job && alert.claimId ? jobClaims(job).find((c) => c.id === alert.claimId) : undefined;
                const payout = isPayoutKind(alert.kind);
                const text = job
                  ? claim
                    ? payoutReminderText(shop, job, claim)
                    : queueReminderText(shop, job, customer, alert.kind)
                  : "";
                return (
                  <li key={alert.key} className="border-b border-border last:border-0">
                    <div className="grid gap-2 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p
                            className={cn(
                              "text-xs font-medium",
                              alert.urgent ? "text-danger" : "text-muted",
                            )}
                          >
                            {alert.title}
                          </p>
                          <Link
                            to="/jobs/$jobId"
                            params={{ jobId: alert.jobId }}
                            className="plate text-lg hover:underline"
                            onClick={() => setOpen(false)}
                          >
                            {alert.plate}
                          </Link>
                          <p className="truncate text-xs text-muted">{alert.detail}</p>
                        </div>
                        <button
                          type="button"
                          className="flex size-9 shrink-0 items-center justify-center rounded-lg text-subtle hover:bg-surface-2 hover:text-foreground"
                          aria-label="ปิดรายการนี้"
                          onClick={() => dismissAlert(alert.key)}
                        >
                          <X className="size-4" />
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {payout && claim ? (
                          <Button
                            size="sm"
                            onClick={() => {
                              updateClaim(alert.jobId, claim.id, patchClaimStatus(claim, "paid"));
                              toast.success("บันทึกรับเงินประกันแล้ว");
                            }}
                          >
                            <Banknote className="size-3.5" />
                            รับเงินแล้ว
                          </Button>
                        ) : alert.kind.endsWith("_in") ? (
                          <Button
                            size="sm"
                            onClick={() => {
                            setArriveId(alert.jobId);
                            setOpen(false);
                            }}
                          >
                            <Check className="size-3.5" />
                            รถเข้าแล้ว
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            onClick={() => {
                              if (!setJobStatus(alert.jobId, "delivered")) return;
                              toast.success("ส่งรถแล้ว");
                            }}
                          >
                            ส่งแล้ว
                          </Button>
                        )}
                        {!payout && customer?.phone ? (
                          <Button asChild size="sm" variant="secondary">
                            <a href={`tel:${customer.phone.replace(/\s/g, "")}`}>
                              <Phone className="size-3.5" />
                              โทร
                            </a>
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void copyReminder(alert.jobId, alert.kind, alert.claimId)}
                        >
                          <Copy className="size-3.5" />
                          คัดลอก
                        </Button>
                        {text ? (
                          <Button asChild size="sm" variant="ghost">
                            <a href={lineShareUrl(text)} target="_blank" rel="noreferrer">
                              <MessageCircle className="size-3.5" />
                              LINE
                            </a>
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-border px-3 py-2">
            <Link
              to="/queue"
              className="text-xs font-medium text-accent"
              onClick={() => setOpen(false)}
            >
              ตารางนัดคิว
            </Link>
            <Link
              to="/reports"
              className="text-xs font-medium text-accent"
              onClick={() => setOpen(false)}
            >
              นัดรับเงินประกัน
            </Link>
          </div>
        </div>
      ) : null}
      <ArriveDialog
        job={jobs.find((job) => job.id === arriveId) ?? null}
        open={Boolean(arriveId)}
        onClose={() => setArriveId("")}
      />
    </div>
  );
}

function QcAlertRow({
  alert,
  onOpen,
  onStart,
}: {
  alert: QueueAlert;
  onOpen: () => void;
  onStart: () => void;
}) {
  const wait = qcWaitLabel(alert.minutes, Boolean(alert.overdue));
  return (
    <li className="grid gap-2 border-t border-border py-2">
      <p className={cn("text-xs font-medium", alert.overdue ? "text-danger" : "text-muted")}>
        {alert.overdue ? "เกิน 2 ชม." : "รอ QC"}
      </p>
      <p className="text-sm font-medium">
        {alert.jobNumber || "ใบงาน"} · <span className="plate">{alert.plate}</span>
      </p>
      <p className="text-xs text-muted">ผู้ตรวจ {alert.inspector || "ยังไม่ระบุ"} · {wait}</p>
      <div className="flex flex-wrap gap-1.5">
        <Button asChild size="sm" variant="secondary">
          <Link to="/jobs/$jobId" params={{ jobId: alert.jobId }} hash="qc-check" onClick={onOpen}>
            เปิดใบงาน
          </Link>
        </Button>
        <Button asChild size="sm">
          <Link to="/jobs/$jobId" params={{ jobId: alert.jobId }} hash="qc-start" onClick={onStart}>
            เริ่มตรวจ
          </Link>
        </Button>
      </div>
    </li>
  );
}
