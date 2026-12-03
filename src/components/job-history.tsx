import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { currentActorHint, subscribeDeviceLabel } from "@/lib/device-label";
import { loadJobHistoryFn } from "@/lib/garage";
import {
  actorIp,
  actorName,
  bangkokMonth,
  formatHistoryWhen,
  HISTORY_KIND_LABEL,
  ROLE_LABEL,
  shiftMonth,
  type HistoryEntry,
} from "@/lib/history";

export function JobHistoryPanel({
  jobId,
  jobNumber,
  plate,
  onClose,
}: {
  jobId: string;
  jobNumber: string;
  plate: string;
  onClose: () => void;
}) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [month, setMonth] = useState(bangkokMonth());
  const [oldest, setOldest] = useState(bangkokMonth());
  const [showEmail, setShowEmail] = useState(false);
  const [denied, setDenied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [actorKey, setActorKey] = useState(0);
  const staffRef = useRef("");

  useEffect(() => subscribeDeviceLabel(() => setActorKey((value) => value + 1)), []);

  useEffect(() => {
    let stop = false;
    setLoading(true);
    setError("");
    const actor = currentActorHint();
    const replace = staffRef.current !== actor.staffName;
    staffRef.current = actor.staffName;
    void loadJobHistoryFn({ data: { jobId, month, staffName: actor.staffName, deviceId: actor.deviceId } })
      .then((result) => {
        if (stop) return;
        setShowEmail(result.showEmail);
        setDenied(result.denied);
        if (result.denied) {
          setEntries([]);
          return;
        }
        setEntries((current) => {
          const map = new Map(replace ? [] : current.map((entry) => [entry.id, entry] as const));
          if (!result.denied) for (const entry of result.entries) map.set(entry.id, entry);
          return [...map.values()].sort((a, b) => b.at.localeCompare(a.at));
        });
      })
      .catch(() => {
        if (!stop) setError("โหลดประวัติไม่สำเร็จ");
      })
      .finally(() => {
        if (!stop) setLoading(false);
      });
    return () => {
      stop = true;
    };
  }, [jobId, month, actorKey]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end bg-black/30 md:items-stretch">
      <button type="button" className="absolute inset-0" aria-label="ปิด" onClick={onClose} />
      <section className="relative z-10 flex max-h-[85dvh] w-full flex-col rounded-t-2xl bg-surface shadow-border md:h-full md:max-h-none md:w-[28rem] md:rounded-none">
        <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h2 className="font-display text-xl font-semibold">ประวัติใบงาน</h2>
            <p className="text-sm text-muted">
              {jobNumber} · {plate} · เรียงจากใหม่ไปเก่า
            </p>
          </div>
          <Button type="button" variant="ghost" onClick={onClose}>
            ปิด
          </Button>
        </header>
        <div className="grid flex-1 gap-3 overflow-y-auto px-4 py-3">
          {denied ? <p className="text-sm text-muted">ไม่มีสิทธิ์ดูประวัติใบนี้</p> : null}
          {error ? <p className="text-sm text-muted">{error}</p> : null}
          {!denied && entries.length === 0 && !loading ? <p className="text-sm text-muted">ยังไม่มีประวัติในเดือนนี้</p> : null}
          {entries.map((entry) => (
            <article key={entry.id} className="grid gap-1 border-l-2 border-border pl-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold">{actorName(entry.actor, showEmail)}</p>
                {ROLE_LABEL[entry.actor.role] ? (
                  <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium">{ROLE_LABEL[entry.actor.role]}</span>
                ) : null}
                <span className="text-sm text-muted">{formatHistoryWhen(entry.at)}</span>
              </div>
              <p className="text-sm font-medium">{HISTORY_KIND_LABEL[entry.action] || "อื่นๆ"}</p>
              {entry.changes.map((change) => (
                <p key={`${entry.id}-${change.field}`} className="text-sm">
                  {change.label}: {change.from || "—"} → {change.to || "—"}
                </p>
              ))}
              {entry.actor.deviceLabel ? <p className="text-xs text-muted">เครื่อง {entry.actor.deviceLabel}</p> : null}
              <p className="text-xs text-muted">IP {actorIp(entry.actor)}</p>
            </article>
          ))}
          {denied ? null : (
          <Button
            type="button"
            variant="secondary"
            disabled={loading}
            onClick={() => {
              const next = shiftMonth(oldest, -1);
              setOldest(next);
              setMonth(next);
            }}
          >
            {loading ? "กำลังโหลด" : "ดูเดือนก่อนหน้า"}
          </Button>
          )}
        </div>
        <p className="border-t border-border px-4 py-3 text-sm font-medium">ประวัติแก้ไขหรือลบไม่ได้</p>
      </section>
    </div>
  );
}
