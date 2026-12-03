import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Input, NativeSelect } from "@/components/ui/input";
import { currentActorHint, subscribeDeviceLabel } from "@/lib/device-label";
import { loadShopHistoryFn } from "@/lib/garage";
import {
  actorIp,
  actorName,
  bangkokDay,
  bangkokMonth,
  formatHistoryWhen,
  HISTORY_KIND_LABEL,
  monthsCovered,
  ROLE_LABEL,
  shiftMonth,
  type HistoryEntry,
  type HistoryKind,
} from "@/lib/history";
import { useGarage } from "@/lib/store";

export const Route = createFileRoute("/history")({ component: HistoryPage });

const KINDS: Array<HistoryKind | "all"> = ["all", "create", "status", "money", "photo", "qc", "vehicle", "other", "delete"];

function HistoryPage() {
  const shop = useGarage((s) => s.shop);
  const [month, setMonth] = useState(bangkokMonth());
  const [staff, setStaff] = useState("ทั้งหมด");
  const [kind, setKind] = useState<HistoryKind | "all">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [jobNumber, setJobNumber] = useState("");
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [showEmail, setShowEmail] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [actorKey, setActorKey] = useState(0);
  const covered = useMemo(() => monthsCovered(month, from, to), [month, from, to]);
  const monthsKey = covered.months.join(",");

  const staffNames = useMemo(() => {
    const names = new Set<string>();
    for (const list of [shop.creators, shop.owners, shop.managers, shop.accountants, shop.advisors, shop.mechanics, shop.contractors, shop.qcInspectors]) {
      for (const name of list ?? []) if (name.trim()) names.add(name.trim());
    }
    return [...names];
  }, [shop]);

  useEffect(() => subscribeDeviceLabel(() => setActorKey((value) => value + 1)), []);

  useEffect(() => {
    let stop = false;
    setLoading(true);
    setError("");
    const months = monthsKey.split(",").filter(Boolean);
    Promise.all(
      months.map((item) =>
        loadShopHistoryFn({
          data: { month: item, staffName: currentActorHint().staffName, deviceId: currentActorHint().deviceId },
        }).catch(() => null),
      ),
    )
      .then((results) => {
        if (stop) return;
        const map = new Map<string, HistoryEntry>();
        let email = false;
        let failed = false;
        for (const result of results) {
          if (!result) {
            failed = true;
            continue;
          }
          email = email || result.showEmail;
          for (const entry of result.entries) map.set(entry.id, entry);
        }
        setShowEmail(email);
        setEntries([...map.values()].sort((a, b) => b.at.localeCompare(a.at)));
        setError(failed ? "โหลดประวัติบางเดือนไม่สำเร็จ" : "");
      })
      .finally(() => {
        if (!stop) setLoading(false);
      });
    return () => {
      stop = true;
    };
  }, [monthsKey, actorKey]);

  const needle = jobNumber.trim().toLowerCase();
  const shown = entries.filter((entry) => {
    if (staff !== "ทั้งหมด" && entry.actor.staffName !== staff) return false;
    if (kind !== "all" && entry.action !== kind && !entry.changes.some((change) => change.kind === kind)) return false;
    if (needle && !entry.jobNumber.toLowerCase().includes(needle)) return false;
    const day = bangkokDay(entry.at);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  });

  return (
    <div className="grid gap-4">
      <header>
        <h1 className="font-display text-3xl font-semibold">ประวัติการแก้ไข</h1>
        <p className="mt-1 text-base text-muted">ใช้ดูว่าใครสร้างหรือแก้ใบงาน และแก้จาก IP ใด</p>
      </header>
      <div className="grid gap-3 md:grid-cols-4">
        <label className="grid gap-1 text-sm font-medium">
          พนักงาน
          <NativeSelect value={staff} onChange={(event) => setStaff(event.target.value)}>
            <option>ทั้งหมด</option>
            {staffNames.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </NativeSelect>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          ช่วงวันที่
          <span className="flex gap-2">
            <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
            <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </span>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          เลขใบงาน
          <Input value={jobNumber} onChange={(event) => setJobNumber(event.target.value)} placeholder="เลขใบงาน" />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          ประเภทการแก้ไข
          <NativeSelect value={kind} onChange={(event) => setKind(event.target.value as HistoryKind | "all")}>
            {KINDS.map((item) => (
              <option key={item} value={item}>
                {item === "all" ? "ทั้งหมด" : HISTORY_KIND_LABEL[item]}
              </option>
            ))}
          </NativeSelect>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button
          type="button"
          className="rounded-lg bg-surface-2 px-3 py-2"
          onClick={() => {
            setFrom("");
            setTo("");
            setMonth((value) => shiftMonth(value, -1));
          }}
        >
          เดือนก่อน
        </button>
        <span className="font-medium">{covered.months.length > 1 ? `${covered.months[0]} – ${covered.months.at(-1)}` : month}</span>
        <button
          type="button"
          className="rounded-lg bg-surface-2 px-3 py-2"
          onClick={() => {
            setFrom("");
            setTo("");
            setMonth((value) => shiftMonth(value, 1));
          }}
          disabled={month >= bangkokMonth()}
        >
          เดือนถัดไป
        </button>
        {loading ? <span className="text-muted">กำลังโหลด</span> : null}
        {covered.truncated ? <span className="text-muted">ช่วงวันที่แสดงได้ 6 เดือนต่อครั้ง</span> : null}
        {error ? <span className="text-muted">{error}</span> : null}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-base" style={{ minWidth: "72rem" }}>
          <colgroup>
            <col style={{ width: "14%" }} />
            <col style={{ width: "16%" }} />
            <col style={{ width: "14%" }} />
            <col style={{ width: "28%" }} />
            <col style={{ width: "14%" }} />
            <col style={{ width: "14%" }} />
          </colgroup>
          <thead>
            <tr className="border-b border-border text-left">
              <th className="px-3 py-3">เวลา</th>
              <th className="px-3 py-3">ผู้แก้ไข</th>
              <th className="px-3 py-3">ใบงาน</th>
              <th className="px-3 py-3">การเปลี่ยนแปลง</th>
              <th className="px-3 py-3">ชื่อเครื่อง</th>
              <th className="px-3 py-3">IP</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-muted">
                  ยังไม่มีรายการ
                </td>
              </tr>
            ) : (
              shown.map((entry) => (
                <tr key={entry.id} className="border-b border-border align-top">
                  <td className="px-3 py-3 whitespace-nowrap">{formatHistoryWhen(entry.at)}</td>
                  <td className="px-3 py-3">
                    {actorName(entry.actor, showEmail)}
                    {ROLE_LABEL[entry.actor.role] ? ` · ${ROLE_LABEL[entry.actor.role]}` : ""}
                  </td>
                  <td className="px-3 py-3">
                    <Link to="/jobs/$jobId" params={{ jobId: entry.jobId }} className="font-semibold hover:underline">
                      {entry.jobNumber || "ใบงาน"}
                    </Link>
                    <div>{entry.plate}</div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-medium">{HISTORY_KIND_LABEL[entry.action] || "อื่นๆ"}</div>
                    {entry.changes.map((change) => (
                      <div key={`${entry.id}-${change.field}`}>
                        {change.label}: {change.from || "—"} → {change.to || "—"}
                      </div>
                    ))}
                  </td>
                  <td className="px-3 py-3">{entry.actor.deviceLabel || "—"}</td>
                  <td className="px-3 py-3 break-all">{actorIp(entry.actor)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-muted">สิทธิ์การดู: เจ้าของ บัญชี และเสมียนเห็นทุกใบงาน · ช่างเห็นเฉพาะงานของตัวเอง · รายการเก่าที่เกิดก่อนรอบนี้จะขึ้นว่าไม่มีบันทึก IP</p>
    </div>
  );
}
