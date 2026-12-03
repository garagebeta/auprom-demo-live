import { createFileRoute } from "@tanstack/react-router";
import { Download, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/label";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { clearBugs, readBugs, recordBug, type DevBug } from "@/lib/dev-log";
import { devAdviseFn, devDecideFn, devInspectFn, devPublishVersionFn, devRememberFn, devRestoreVersionFn, devSetDeviceFn, devUnlockFn } from "@/lib/dev";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import { deviceClientId, saveDeviceLabel } from "@/lib/device-label";
import { STATUS_LABEL } from "@/lib/constants";
import { jobPhotoCount } from "@/lib/album";
import { APP_VERSION_NAME } from "@/lib/app-version";
import { cloudStatusFn, createBackupFn, downloadBackupFn, restoreBackupFn } from "@/lib/garage";
import { useGarage } from "@/lib/store";
import { DEV_TOKEN_KEY as TOKEN_KEY } from "@/components/dev-subnav";
import type { Customer, Job, ShopInfo } from "@/lib/types";
import { MAX_JOB_PHOTOS, PHOTO_REF_QUOTA } from "@/lib/photos";

export const Route = createFileRoute("/dev")({ component: DevPage });

type AppVersion = {
  id: string;
  name: string;
  cents: number;
  note: string;
  at: string;
  jobCount: number;
  customerCount: number;
};
function staffRank(who: string, shop: ShopInfo): string {
  const plain = who.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const hit = (list: string[] | undefined) =>
    (list ?? []).some((item) => {
      const name = item.trim();
      return name.length > 0 && (plain === name || who.startsWith(name));
    });
  if (hit(shop.creators)) return "ผู้สร้าง";
  if (hit(shop.owners)) return "เจ้าของ";
  if (hit(shop.managers)) return "ผู้จัดการ";
  if (hit(shop.accountants)) return "บัญชี";
  if (hit(shop.advisors) || hit(shop.qcInspectors)) return "เสมียน";
  if (hit(shop.mechanics) || hit(shop.contractors)) return "ช่าง";
  if (who.includes("@")) return "บัญชีล็อกอิน";
  return "ยังไม่ระบุ";
}

type AccessRow = { ip: string; at: string; who: string; deviceId?: string };

function plainStaffName(who: string): { name: string; nick: string } {
  const match = who.trim().match(/^(.*)\s\(([^)]*)\)$/);
  if (!match) return { name: who.trim(), nick: "" };
  return { name: (match[1] || "").trim(), nick: (match[2] || "").trim() };
}

function staffChoices(shop: ShopInfo): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of [shop.creators, shop.owners, shop.managers, shop.accountants, shop.advisors, shop.qcInspectors, shop.mechanics, shop.contractors]) {
    for (const item of list ?? []) {
      const name = item.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}
type Decision = { id: string; text: string; status: "approved" | "rejected" | "seen"; at: string };
type Proposal = { text: string; status: "pending" | "approved" | "rejected" };
type BackupRow = { id: string; savedAt: string; jobCount: number; customerCount: number };

type Inspect = {
  ownerMode: string;
  garageBytes: number;
  mediaCount: number;
  mediaBytes: number;
  backupCount: number;
  backupBytes: number;
  fileLimit: number;
  usedBytes: number;
  links?: { databaseUrl: string; backupUrl: string; backupPath: string; garagePath: string };
  access?: AccessRow[];
  learning?: Decision[];
  versions?: AppVersion[];
  currentVersion?: string;
  threats?: Array<{ ip: string; at: string; kind: string; note: string }>;
  signupRequests?: Array<{ email: string; name: string; code: string; exp: number; sent: boolean }>;
};

type Cloud = {
  savedAt: string;
  jobCount: number;
  customerCount: number;
  backupCount: number;
};

const GROK_NOTES = [
  "ยกเลิกการอัปรูปขึ้น Google Drive แล้ว รูปใหม่อยู่กับใบงาน กดเซฟลงเครื่องหรือแชร์ในอัลบั้ม รูปเดิมที่ขึ้น Drive ไปแล้วยังเปิดดูได้",
  "ก่อนทดลองแก้ข้อมูลใหญ่ ให้กดสำรองตอนนี้ ถ้าอัปเดตแล้วพัง ให้เรียกคืนเวอร์ชันก่อนหน้าในเมนูนี้",
  "เรียกคืนเวอร์ชันได้ใบงานและลูกค้า แต่ไฟล์รูปที่ถูกลบจากที่เก็บจะไม่กลับมา",
  "อย่าฝังรูปใหญ่ในชีต ระบบย่อเป็น JPEG แล้วแยกไฟล์ออกจากใบงาน เพื่อไม่ให้หน้าโหลดค้าง",
];

const STORAGE_QUOTA = 100 * 1024 * 1024 * 1024;
const DRIVE_STORAGE_QUOTA = 100 * 1024 * 1024 * 1024;

function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const kb = n / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function JobAdmin() {
  const jobs = useGarage((s) => s.jobs);
  const setJobStatus = useGarage((s) => s.setJobStatus);
  const deleteJob = useGarage((s) => s.deleteJob);
  const [query, setQuery] = useState("");
  const [pick, setPick] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const q = query.trim().toLowerCase();
  const matches = jobs
    .filter((job) => q && (job.plate.toLowerCase().includes(q) || job.jobNumber.toLowerCase().includes(q)))
    .slice(0, 8);
  const job = jobs.find((row) => row.id === pick);
  const confirmed = !!job && confirmText.trim() === job.jobNumber;

  return (
    <Card className="grid gap-3 p-4">
      <div>
        <h2 className="font-display font-semibold">ยกเลิกหรือลบใบงาน</h2>
        <p className="mt-1 text-sm text-muted">ค้นหาจากทะเบียนหรือเลขใบงาน แล้วยืนยันก่อนลบ</p>
      </div>
      <Field label="ทะเบียนหรือเลขใบงาน">
        <Input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPick("");
            setConfirmText("");
          }}
          placeholder="เช่น กข 1234 หรือ OP-2610-001"
        />
      </Field>
      {matches.length > 0 ? (
        <ul className="grid gap-2">
          {matches.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className={cnRow(pick === row.id)}
                onClick={() => {
                  setPick(row.id);
                  setConfirmText("");
                }}
              >
                {row.jobNumber} · {row.plate} · {STATUS_LABEL[row.status]}
              </button>
            </li>
          ))}
        </ul>
      ) : q ? (
        <p className="text-sm text-muted">ไม่พบใบงาน</p>
      ) : null}
      {job ? (
        <div className="grid gap-3 rounded-xl bg-surface-2 p-3">
          <p className="font-medium">
            {job.jobNumber} · {job.plate} · {STATUS_LABEL[job.status]}
          </p>
          {job.status === "cancelled" ? (
            <Button type="button" variant="secondary" onClick={() => setJobStatus(job.id, "received")}>
              เปิดงานอีกครั้ง
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={() => setJobStatus(job.id, "cancelled")}>
              ยกเลิกใบงาน
            </Button>
          )}
          <Field label="พิมพ์เลขใบงานเพื่อยืนยันลบ">
            <Input
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
              placeholder={job.jobNumber}
            />
          </Field>
          <Button
            type="button"
            variant="ghost"
            className="justify-self-start text-danger"
            disabled={!confirmed}
            onClick={() => {
              deleteJob(job.id);
              setPick("");
              setQuery("");
              setConfirmText("");
              toast.success("ลบใบงานแล้ว");
            }}
          >
            ยืนยันลบใบงาน
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function cnRow(on: boolean) {
  return on
    ? "w-full rounded-lg bg-primary px-3 py-2 text-left text-sm text-primary-foreground"
    : "w-full rounded-lg bg-surface px-3 py-2 text-left text-sm shadow-border";
}

function DevPage() {
  const user = useCurrentUser();
  const jobs = useGarage((s) => s.jobs);
  const shop = useGarage((s) => s.shop);
  const customers = useGarage((s) => s.customers);
  const blacklist = useGarage((s) => s.blacklist);
  const hydrated = useGarage((s) => s.hydrated);
  const syncing = useGarage((s) => s.syncing);
  const lastSyncedAt = useGarage((s) => s.lastSyncedAt);
  const hydrateFromServer = useGarage((s) => s.hydrateFromServer);
  const applyGarage = useGarage((s) => s.applyGarage);
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [bugs, setBugs] = useState<DevBug[]>([]);
  const [note, setNote] = useState("");
  const [cloud, setCloud] = useState<Cloud | null>(null);
  const [inspect, setInspect] = useState<Inspect | null>(null);
  const [advice, setAdvice] = useState("");
  const [adviceBusy, setAdviceBusy] = useState(false);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [versionNote, setVersionNote] = useState("");
  const [restoreId, setRestoreId] = useState("");
  const [confirmName, setConfirmName] = useState("");
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [backupBusy, setBackupBusy] = useState("");
  const [editKey, setEditKey] = useState("");
  const [editName, setEditName] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const asked = useRef(false);

  useEffect(() => {
    setToken(sessionStorage.getItem(TOKEN_KEY) || "");
    const refresh = () => setBugs(readBugs());
    refresh();
    window.addEventListener("ouprom-bugs", refresh);
    return () => window.removeEventListener("ouprom-bugs", refresh);
  }, []);

  const findings = useMemo(
    () => localFindings(jobs, customers, bugs, cloud, inspect, lastSyncedAt),
    [jobs, customers, bugs, cloud, inspect, lastSyncedAt],
  );

  async function unlock(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const result = await devUnlockFn({ data: { password } });
      if (!result.ok) {
        toast.error(result.locked ? "ระงับชั่วคราว เพราะรหัสผิดหลายครั้ง" : "รหัสไม่ถูกต้อง");
        return;
      }
      sessionStorage.setItem(TOKEN_KEY, result.token);
      setToken(result.token);
      setPassword("");
      toast.success("เข้าเมนู Developer แล้ว");
    } catch {
      toast.error("ตรวจรหัสไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function loadStats(current = token) {
    if (!current) return;
    setBusy(true);
    try {
      const [status, storage] = await Promise.all([
        cloudStatusFn(),
        devInspectFn({ data: { token: current } }),
      ]);
      setCloud({
        savedAt: status.savedAt,
        jobCount: status.jobCount,
        customerCount: status.customerCount,
        backupCount: status.backupCount,
      });
      setBackups(status.backups ?? []);
      setInspect(storage);
      const known = new Map((storage.learning ?? []).map((row) => [row.text, row.status]));
      setProposals((currentRows) =>
        currentRows.map((row) => {
          const status = known.get(row.text);
          if (status === "approved" || status === "rejected") return { ...row, status };
          return row;
        }),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "อ่านฐานข้อมูลไม่สำเร็จ";
      if (/หมดเวลา|ไม่ได้รับอนุญาต/.test(message)) lock();
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!token) return;
    void loadStats(token);
    // load once when the session token appears
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  function lock() {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken("");
    setInspect(null);
    setProposals([]);
    asked.current = false;
  }

  async function publishVersion() {
    if (!token) return;
    const next = (inspect?.versions ?? []).length === 0 ? "ERP 1.01" : "เวอร์ชันถัดไป +0.01";
    if (!window.confirm(`ยืนยันบันทึก ${next} จากข้อมูลร้านตอนนี้?`)) return;
    setBusy(true);
    try {
      await devPublishVersionFn({ data: { token, note: versionNote } });
      setVersionNote("");
      toast.success("บันทึกเวอร์ชันแล้ว");
      await loadStats(token);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "บันทึกเวอร์ชันไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function confirmRestore() {
    if (!token || !restoreId) return;
    setBusy(true);
    try {
      const result = await devRestoreVersionFn({ data: { token, id: restoreId, confirm: confirmName } });
      setRestoreId("");
      setConfirmName("");
      toast.success(`เรียกคืน ${result.name} แล้ว`);
      await hydrateFromServer({ force: true });
      await loadStats(token);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "เรียกคืนไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  function mergeProposals(lines: string[]) {
    setProposals((currentRows) => {
      const next = [...currentRows];
      for (const line of lines) {
        const text = line.replace(/\s+/g, " ").trim();
        if (text.length < 8 || next.some((row) => row.text === text)) continue;
        next.push({ text, status: "pending" });
      }
      return next.slice(0, 12);
    });
    if (token && lines.length) void devRememberFn({ data: { token, lines } }).catch(() => undefined);
  }

  async function askGrok() {
    if (!token) return;
    setAdviceBusy(true);
    try {
      const summary = [
        "สรุประบบอู่พร้อมสำหรับผู้พัฒนา ไม่มีชื่อลูกค้าหรือทะเบียน",
        `รุ่น ${APP_VERSION_NAME} งานในเครื่อง ${jobs.length} ลูกค้า ${customers.length} แบล็คลิส ${blacklist.length} ซิงก์ล่าสุด ${lastSyncedAt || "ไม่มี"} hydrated ${hydrated} syncing ${syncing}`,
        cloud ? `คลาวด์ งาน ${cloud.jobCount} ลูกค้า ${cloud.customerCount} สำรอง ${cloud.backupCount} บันทึก ${cloud.savedAt || "ไม่มี"}` : "ยังไม่อ่านคลาวด์",
        inspect
          ? `ความจุ garage.json ${inspect.garageBytes} ไบต์ รูป ${inspect.mediaCount} ไฟล์ ${inspect.mediaBytes} ไบต์ สำรอง ${inspect.backupBytes} ไบต์ รวม ${inspect.usedBytes} เพดานไฟล์ ${inspect.fileLimit}`
          : "ยังไม่มีความจุ",
        `บั๊กในเครื่อง ${bugs.length} รายการ: ${bugs.slice(0, 6).map((bug) => bug.message).join(" | ") || "ไม่มี"}`,
        `จุดที่ระบบเห็นเอง: ${findings.join(" | ") || "ไม่มี"}`,
        `งานที่ควรทำ: ${GROK_NOTES.join(" | ")}`,
      ].join("\n");
      const result = await devAdviseFn({ data: { token, summary } });
      if (!result.ok && result.reason === "no-key") {
        mergeProposals(findings);
        setAdvice(GROK_NOTES.map((line) => `- ${line}`).join("\n"));
        toast.message("ยังไม่ได้ตั้งคีย์ Grok แสดงคำแนะนำจากข้อมูลในระบบแทน");
        return;
      }
      if (!result.ok) {
        toast.error("Grok ตอบไม่สำเร็จ");
        mergeProposals(findings);
        return;
      }
      setAdvice(result.text);
      mergeProposals([...findings, ...proposalLines(result.text)]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "ขอคำแนะนำไม่สำเร็จ");
    } finally {
      setAdviceBusy(false);
    }
  }

  useEffect(() => {
    if (!token || !inspect || asked.current) return;
    asked.current = true;
    void askGrok();
    // ถามครั้งเดียวหลังโหลดข้อมูล ไม่ถามซ้ำทุกครั้งที่เรนเดอร์
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, inspect]);

  async function snapshotNow() {
    setBackupBusy("create");
    try {
      const res = await createBackupFn();
      setBackups(res.backups);
      toast.success("สำรองชุดนี้บนคลาวด์แล้ว");
      if (token) await loadStats(token);
    } catch {
      toast.error("สำรองไม่สำเร็จ — ตรวจเน็ตแล้วลองอีกครั้ง");
    } finally {
      setBackupBusy("");
    }
  }

  async function restoreBackup(id: string) {
    if (!window.confirm("กู้คืนชุดนี้จะทับงานบนเครื่อง ระบบสำรองชุดปัจจุบันไว้บนก่อน ทำต่อไหม?")) return;
    setBackupBusy(id);
    try {
      const data = await restoreBackupFn({ data: { id } });
      applyGarage(data);
      toast.success("กู้คืนงานจากชุดสำรองแล้ว");
      if (token) await loadStats(token);
    } catch {
      toast.error("กู้คืนไม่สำเร็จ");
    } finally {
      setBackupBusy("");
    }
  }

  async function downloadStored(id: string, savedAt: string) {
    setBackupBusy(`dl-${id}`);
    try {
      const blob = await downloadBackupFn({ data: { id } });
      downloadJson(`ou-prom-backup-${savedAt.slice(0, 10)}.json`, blob);
      toast.success("ดาวน์โหลดชุดสำรองแล้ว");
    } catch {
      toast.error("ดาวน์โหลดชุดสำรองไม่สำเร็จ");
    } finally {
      setBackupBusy("");
    }
  }

  async function decide(text: string, status: "approved" | "rejected") {
    if (!token) return;
    setProposals((rows) => rows.map((row) => (row.text === text ? { ...row, status } : row)));
    try {
      await devDecideFn({ data: { token, text, status } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "บันทึกคำตัดสินไม่สำเร็จ");
    }
  }

  async function renameSeat(row: AccessRow) {
    const nextName = editName.trim();
    if (!token || !nextName) return;
    const nick = plainStaffName(row.who).nick;
    setRenameBusy(true);
    try {
      const result = await devSetDeviceFn({
        data: { token, ip: row.ip, deviceId: row.deviceId || "", name: nextName, nick },
      });
      setInspect((current) =>
        current
          ? {
              ...current,
              access: (current.access ?? []).map((item) =>
                item.ip === row.ip && (item.deviceId || "") === (row.deviceId || "") ? { ...item, who: result.who } : item,
              ),
            }
          : current,
      );
      if (user && row.deviceId && row.deviceId === deviceClientId(user.id)) {
        saveDeviceLabel(user.id, { name: nextName, nick }, true);
      }
      setEditKey("");
      toast.success("เปลี่ยนชื่อบน IP นี้แล้ว");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "เปลี่ยนชื่อไม่สำเร็จ");
    } finally {
      setRenameBusy(false);
    }
  }

  const usage = useMemo(() => usageFromJobs(jobs), [jobs]);
  const names = useMemo(() => staffChoices(shop), [shop]);

  if (!token) {
    return (
      <div className="mx-auto grid max-w-md gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold">Developer</h1>
          <p className="mt-1 text-sm text-muted">ผู้สร้างระบบ ผู้สร้างเอ และผู้สร้างบี ใส่รหัสนี้แล้วใช้ได้ทุกอย่างในเมนู Developer ช่าง เสมียน บัญชี และผู้จัดการยังไม่ถูกจำกัดสิทธิ์</p>
        </div>
        <Card className="grid gap-3 p-4">
          <form onSubmit={unlock} className="grid gap-3">
            <Field label="รหัสผ่าน">
              <Input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Button type="submit" disabled={busy || !password}>
              เข้าสู่เมนู
            </Button>
          </form>
        </Card>
      </div>
    );
  }

  const photoCount = usage.refs;
  const photoQuota = PHOTO_REF_QUOTA;
  const used = inspect?.usedBytes ?? 0;
  const cap = STORAGE_QUOTA;
  const pct = Math.min(100, Math.round((used / cap) * 1000) / 10);
  const restoreTarget = (inspect?.versions ?? []).find((row) => row.id === restoreId);
  const currentVersion = inspect?.currentVersion || APP_VERSION_NAME;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-semibold">Developer</h1>
          <p className="mt-1 text-sm text-muted">
            เวอร์ชันปัจจุบัน {currentVersion} · บั๊ก ข้อมูลคลาวด์ สำรองข้อมูล และความจุของร้าน
          </p>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void loadStats()}>
            รีเฟรช
          </Button>
          <Button type="button" variant="ghost" onClick={lock}>
            ล็อก
          </Button>
        </div>
      </div>

      <JobAdmin />

      <VersionCard
        versions={inspect?.versions ?? []}
        current={currentVersion}
        note={versionNote}
        busy={busy}
        onNote={setVersionNote}
        onPublish={() => void publishVersion()}
        onRestore={(id) => {
          setConfirmName("");
          setRestoreId(id);
        }}
      />

      <Card className="grid gap-2 p-4">
        <h2 className="font-display font-semibold">Grok แนะนำให้ Developer</h2>
        <ul className="grid gap-1.5 text-sm text-muted">
          {GROK_NOTES.map((line) => (
            <li key={line}>- {line}</li>
          ))}
        </ul>
      </Card>

      <div className="grid gap-3 lg:grid-cols-3">
        <Card className="grid gap-2 p-4">
          <p className="text-sm text-muted">งานในเครื่อง / คลาวด์</p>
          <p className="font-display text-2xl font-semibold">
            {jobs.length}
            <span className="text-base text-muted"> / {cloud?.jobCount ?? "—"}</span>
          </p>
          <p className="text-sm text-muted">ลูกค้า {customers.length} / {cloud?.customerCount ?? "—"} · แบล็คลิส {blacklist.length}</p>
        </Card>
        <Card className="grid gap-2 p-4">
          <p className="text-sm text-muted">รูปในใบงาน / ไฟล์สื่อ</p>
          <p className="font-display text-2xl font-semibold">
            {photoCount}
            <span className="text-base text-muted"> / {photoQuota}</span>
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full bg-primary" style={{ width: `${Math.min(100, Math.round((photoCount / photoQuota) * 100))}%` }} />
          </div>
          <p className="text-xs text-muted">
            เพดานรหัสรูปทั้งร้าน {photoQuota.toLocaleString("th-TH")} · อัลบั้มละไม่เกิน {MAX_JOB_PHOTOS.toLocaleString("th-TH")} รหัส · ไฟล์สื่อ {inspect?.mediaCount ?? "—"} ไฟล์
            {inspect ? ` · ${bytes(inspect.mediaBytes)}` : ""}
          </p>
        </Card>
        <Card className="grid gap-2 p-4">
          <p className="text-sm text-muted">ความจุที่ใช้ โดยประมาณ</p>
          <p className="font-display text-2xl font-semibold">
            {inspect ? bytes(used) : "—"}
            <span className="text-base text-muted"> / {bytes(cap)}</span>
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full bg-primary" style={{ width: `${Math.min(100, pct)}%` }} />
          </div>
          <p className="text-xs text-muted">
            {pct}% ของโควต้าที่เก็บไฟล์เดโม 100 GB · ไฟล์เดียวไม่เกิน {inspect ? bytes(inspect.fileLimit) : "50 MB"}
          </p>
        </Card>
      </div>

      <Card className="grid gap-3 p-4">
        <div>
          <h2 className="font-display font-semibold">Usage</h2>
          <p className="text-sm text-muted">นับจากใบงานในเครื่องและขนาดไฟล์ที่มีอยู่แล้ว ไม่ดาวน์โหลดรูป ไม่เรียก Google Drive จึงไม่กินโควต้าและ egress</p>
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          <div className="grid gap-1 rounded-lg bg-surface-2 p-3 text-sm">
            <p className="font-medium">ระบบ</p>
            <p>งาน {jobs.length} · ลูกค้า {customers.length}</p>
            <p>รูปอ้างอิง {usage.refs} / เพดาน {photoQuota}</p>
            <p>Drive {usage.drive} · สื่อ {usage.media} · ฝังในใบงาน {usage.inline}</p>
            <p className="text-muted">เพดาน {photoQuota.toLocaleString("th-TH")} รหัสทั้งร้าน เก็บแค่รหัส ไม่โหลดไฟล์ จึงไม่กินโควต้าและ egress</p>
          </div>
          <div className="grid gap-1 rounded-lg bg-surface-2 p-3 text-sm">
            <p className="font-medium">ที่เก็บไฟล์เดโม (ฐานข้อมูล)</p>
            <p>ใช้ไป {inspect ? bytes(used) : "—"} / {bytes(STORAGE_QUOTA)}</p>
            <p>ใบงาน {inspect ? bytes(inspect.garageBytes) : "—"} · สื่อ {inspect ? bytes(inspect.mediaBytes) : "—"}</p>
            <p>สำรอง {inspect ? bytes(inspect.backupBytes) : "—"} · {inspect?.backupCount ?? 0} ชุด</p>
            <p className="text-muted">โควต้า Storage แผน Pro 100 GB · egress 250 GB/เดือน ไม่ได้วัดสดเพราะต้องดึงไฟล์</p>
          </div>
          <div className="grid gap-1 rounded-lg bg-surface-2 p-3 text-sm">
            <p className="font-medium">Google Drive</p>
            <p>รหัสรูป {usage.drive} ไฟล์</p>
            <p>โฟลเดอร์ใบงาน {usage.folders} โฟลเดอร์</p>
            <p>เพดานแผน {bytes(DRIVE_STORAGE_QUOTA)}</p>
            <p className="text-muted">ไม่ทราบไบต์ที่ใช้บน Drive เพราะไม่ได้เรียก API รูปเก็บบน Drive ระบบเก็บแค่รหัส</p>
          </div>
        </div>
      </Card>

      <Card className="grid gap-3 p-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="font-display font-semibold">สำรองข้อมูล</h2>
            <p className="text-sm text-muted">ย้ายมาจากตั้งค่าอู่ เก็บย้อนหลังบนคลาวด์ และดาวน์โหลดได้</p>
          </div>
          <Button type="button" disabled={Boolean(backupBusy)} onClick={() => void snapshotNow()}>
            {backupBusy === "create" ? "กำลังสำรอง…" : "สำรองตอนนี้"}
          </Button>
        </div>
        {backups.length === 0 ? (
          <p className="text-sm text-muted">ยังไม่มีชุดย้อนหลัง</p>
        ) : (
          <ul className="grid gap-2">
            {backups.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
                <div>
                  <p className="font-medium">{new Date(row.savedAt).toLocaleString("th-TH")}</p>
                  <p className="text-xs text-muted">{row.jobCount} งาน · {row.customerCount} ลูกค้า</p>
                </div>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={Boolean(backupBusy)} onClick={() => void restoreBackup(row.id)}>
                    <RotateCcw className="size-3.5" />
                    {backupBusy === row.id ? "กำลังกู้…" : "กู้คืน"}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" disabled={Boolean(backupBusy)} onClick={() => void downloadStored(row.id, row.savedAt)}>
                    <Download className="size-3.5" />
                    ดาวน์โหลด
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="grid gap-3 p-4">
        <h2 className="font-display font-semibold">ฐานข้อมูล</h2>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <Stat label="garage.json" value={inspect ? bytes(inspect.garageBytes) : "—"} />
          <Stat label="ไฟล์รูป" value={inspect ? `${inspect.mediaCount} ไฟล์ · ${bytes(inspect.mediaBytes)}` : "—"} />
          <Stat label="ไฟล์สำรอง" value={inspect ? `${inspect.backupCount} ไฟล์ · ${bytes(inspect.backupBytes)}` : "—"} />
          <Stat label="ซิงก์ล่าสุด" value={lastSyncedAt ? new Date(lastSyncedAt).toLocaleString("th-TH") : "ยังไม่มี"} />
          <Stat label="คลาวด์บันทึก" value={cloud?.savedAt ? new Date(cloud.savedAt).toLocaleString("th-TH") : "—"} />
          <Stat label="สถานะเครื่อง" value={hydrated ? (syncing ? "กำลังซิงก์" : "พร้อม") : "ยังโหลดไม่ครบ"} />
        </dl>
        {inspect?.links ? (
          <div className="flex flex-wrap gap-3 text-sm">
            <a className="font-medium text-accent hover:underline" href={inspect.links.databaseUrl} target="_blank" rel="noreferrer">
              เปิดฐานข้อมูล
            </a>
            <a className="font-medium text-accent hover:underline" href={inspect.links.backupUrl} target="_blank" rel="noreferrer">
              เปิดที่เก็บสำรอง
            </a>
          </div>
        ) : null}
        {inspect?.links ? (
          <p className="break-all text-xs text-muted">
            ไฟล์ข้อมูล {inspect.links.garagePath} · สำรอง {inspect.links.backupPath}
          </p>
        ) : null}
      </Card>

      <Card className="grid gap-3 p-4">
        <h2 className="font-display text-xl font-semibold">IP ที่เข้าใช้งาน</h2>
        <p className="text-base text-muted">แต่ละ IP จำชื่อจากป้าย «ใช้งานโดย» ของเครื่องนั้น พนักงานเปลี่ยนเองไม่ได้ ผู้สร้างเปลี่ยนให้จากตารางนี้</p>
        {(inspect?.access ?? []).length === 0 ? (
          <p className="text-base text-muted">ยังไม่มีรายการ</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full table-fixed border-collapse text-base" style={{ minWidth: "52rem" }}>
              <colgroup>
                <col style={{ width: "8%" }} />
                <col style={{ width: "24%" }} />
                <col style={{ width: "28%" }} />
                <col style={{ width: "16%" }} />
                <col style={{ width: "24%" }} />
              </colgroup>
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="px-3 py-3 font-semibold">ลำดับ</th>
                  <th className="px-3 py-3 font-semibold">IP</th>
                  <th className="px-3 py-3 font-semibold">ชื่อ</th>
                  <th className="px-3 py-3 font-semibold">สถานะ</th>
                  <th className="px-3 py-3 font-semibold">เข้าใช้เมื่อ</th>
                </tr>
              </thead>
              <tbody>
                {(inspect?.access ?? []).slice(0, 40).map((row, index) => {
                  const key = `${row.deviceId || ""}|${row.ip}|${index}`;
                  const editing = editKey === key;
                  return (
                  <tr key={key} className="border-b border-border last:border-0">
                    <td className="px-3 py-3 text-center font-medium">{index + 1}</td>
                    <td className="px-3 py-3 font-medium break-all">{row.ip}</td>
                    <td className="px-3 py-3 font-semibold break-words">
                      {editing ? (
                        <form
                          className="grid gap-2"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void renameSeat(row);
                          }}
                        >
                          <NativeSelect value={editName} onChange={(event) => setEditName(event.target.value)}>
                            {names.map((item) => (
                              <option key={item}>{item}</option>
                            ))}
                          </NativeSelect>
                          <div className="flex gap-2">
                            <Button type="submit" size="sm" disabled={renameBusy || !editName.trim()}>
                              {renameBusy ? "กำลังบันทึก" : "บันทึก"}
                            </Button>
                            <Button type="button" size="sm" variant="ghost" onClick={() => setEditKey("")}>
                              ยกเลิก
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{row.who?.trim() || "ยังไม่ตั้งชื่อ"}</span>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setEditKey(key);
                              setEditName(plainStaffName(row.who || "").name || names[0] || "");
                            }}
                          >
                            เปลี่ยน
                          </Button>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3">{staffRank(row.who || "", shop)}</td>
                    <td className="px-3 py-3 whitespace-nowrap">{new Date(row.at).toLocaleString("th-TH")}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="grid gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-semibold">บั๊กในเบราว์เซอร์</h2>
            <p className="text-sm text-muted">{bugs.length} รายการบนเครื่องนี้</p>
          </div>
          <Button type="button" variant="ghost" disabled={bugs.length === 0} onClick={() => clearBugs()}>
            ล้าง
          </Button>
        </div>
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            recordBug({ kind: "note", message: note, detail: "" });
            setNote("");
          }}
        >
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="จดบั๊กหรืออาการที่เจอ" rows={2} />
          <Button type="submit" variant="secondary" className="w-fit" disabled={!note.trim()}>
            จดบันทึก
          </Button>
        </form>
        <ul className="grid gap-1.5 text-sm">
          {bugs.slice(0, 12).map((bug) => (
            <li key={bug.id} className="rounded-lg bg-surface-2 px-3 py-2">
              <p className="font-medium">{bug.message}</p>
              <p className="text-xs text-muted">{bug.kind} · {new Date(bug.at).toLocaleString("th-TH")}</p>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="grid gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display font-semibold">คำแนะนำเพิ่ม</h2>
          <Button type="button" variant="secondary" disabled={adviceBusy} onClick={() => void askGrok()}>
            {adviceBusy ? "กำลังถาม…" : "ถาม Grok อีกครั้ง"}
          </Button>
        </div>
        {advice ? <p className="whitespace-pre-wrap text-sm text-muted">{advice}</p> : null}
        <ul className="grid gap-2">
          {proposals.map((row) => (
            <li key={row.text} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
              <p>{row.text}</p>
              {row.status === "pending" ? (
                <div className="flex gap-2">
                  <Button type="button" size="sm" onClick={() => void decide(row.text, "approved")}>อนุมัติ</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => void decide(row.text, "rejected")}>ไม่เอา</Button>
                </div>
              ) : (
                <span className="text-xs text-muted">{row.status === "approved" ? "อนุมัติแล้ว" : "ไม่เอา"}</span>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Dialog open={Boolean(restoreTarget)} onOpenChange={(next) => !next && setRestoreId("")}>
        <DialogContent title={restoreTarget ? `เรียกคืน ${restoreTarget.name}` : "เรียกคืน"}>
          {restoreTarget ? (
            <div className="grid gap-3">
              <p className="text-sm text-muted">พิมพ์ชื่อเวอร์ชัน {restoreTarget.name} เพื่อยืนยัน ข้อมูลร้านปัจจุบันจะถูกแทนที่</p>
              <Input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder={restoreTarget.name} />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setRestoreId("")}>ยกเลิก</Button>
                <Button type="button" disabled={busy || confirmName.trim() !== restoreTarget.name} onClick={() => void confirmRestore()}>
                  เรียกคืน
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-surface-2 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function localFindings(
  jobs: Job[],
  customers: Customer[],
  bugs: DevBug[],
  cloud: Cloud | null,
  inspect: Inspect | null,
  lastSyncedAt: string,
): string[] {
  const lines: string[] = [];
  if (bugs.length) lines.push(`มีบั๊กค้างในเบราว์เซอร์ ${bugs.length} รายการ ควรดูข้อความก่อนปล่อยรุ่นใหม่`);
  if (cloud && cloud.jobCount !== jobs.length) {
    lines.push(`จำนวนงานในเครื่อง ${jobs.length} ไม่ตรงคลาวด์ ${cloud.jobCount} ตรวจการซิงก์ก่อนแก้ข้อมูล`);
  }
  if (cloud && cloud.customerCount !== customers.length) {
    lines.push(`จำนวนลูกค้าในเครื่อง ${customers.length} ไม่ตรงคลาวด์ ${cloud.customerCount}`);
  }
  if (!lastSyncedAt) lines.push("เครื่องนี้ยังไม่มีเวลาซิงก์ล่าสุด");
  else if (Date.now() - Date.parse(lastSyncedAt) > 24 * 60 * 60 * 1000) lines.push("ซิงก์ล่าสุดเกิน 1 วัน");
  const noPlate = jobs.filter((job) => !job.plate.trim()).length;
  if (noPlate) lines.push(`มี ${noPlate} ใบงานที่ไม่มีทะเบียน`);
  const openInsurance = jobs.filter((job) => job.jobType === "insurance" && job.status !== "cancelled" && !(job.claims?.length)).length;
  if (openInsurance) lines.push(`งานประกัน ${openInsurance} ใบยังไม่มีใบเคลม`);
  const heavy = jobs.filter((job) => jobPhotoCount(job) >= MAX_JOB_PHOTOS).length;
  if (heavy) lines.push(`${heavy} ใบงานรูปเต็ม ${MAX_JOB_PHOTOS} รูปแล้ว`);
  if (inspect && inspect.garageBytes > 2 * 1024 * 1024) {
    lines.push("garage.json ใหญ่เกิน 2 MB ตรวจว่ารูปถูกย้ายออกไปไฟล์สื่อครบหรือยัง");
  }
  if (inspect && inspect.usedBytes > STORAGE_QUOTA * 0.8) {
    lines.push("ความจุที่เก็บไฟล์เดโมเกิน 80% ของโควต้า 100 GB");
  }
  const orphanCustomers = customers.filter((customer) => !jobs.some((job) => job.customerId === customer.id)).length;
  if (orphanCustomers > 20) lines.push(`ลูกค้าที่ไม่มีใบงาน ${orphanCustomers} คน ตรวจรายชื่อซ้ำ`);
  return lines;
}

function usageFromJobs(jobs: Job[]) {
  let drive = 0;
  let media = 0;
  let inline = 0;
  let folders = 0;
  for (const job of jobs) {
    if (job.driveFolderId) folders += 1;
    for (const src of jobRefs(job)) {
      if (src.startsWith("drive:")) drive += 1;
      else if (src.startsWith("media:")) media += 1;
      else if (src.startsWith("data:")) inline += 1;
    }
  }
  return { refs: drive + media + inline, drive, media, inline, folders };
}

function jobRefs(job: Job): string[] {
  return [
    ...(job.album ?? []),
    ...(job.afterAlbum ?? []),
    ...(job.partsAlbum ?? []),
    ...job.damages.flatMap((row) => row.photos ?? []),
    ...(job.claims ?? []).flatMap((claim) => claim.album ?? []),
  ].filter(Boolean);
}

function proposalLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^[-*]\s*/, "").trim())
    .filter((line) => line.length > 8 && !line.includes("ไม่มีข้อเสนอใหม่"));
}

function VersionCard({
  versions,
  current,
  note,
  busy,
  onNote,
  onPublish,
  onRestore,
}: {
  versions: AppVersion[];
  current: string;
  note: string;
  busy: boolean;
  onNote: (value: string) => void;
  onPublish: () => void;
  onRestore: (id: string) => void;
}) {
  const next = versions.length === 0 ? "ERP 1.01" : `ERP ${((Math.max(...versions.map((row) => row.cents)) + 1) / 100).toFixed(2)}`;
  return (
    <Card className="grid gap-3 p-4">
      <div>
        <h2 className="font-display font-semibold">เวอร์ชันระบบ {current}</h2>
        <p className="text-sm text-muted">
          ทุกครั้งที่ระบบอัปเดต จะเก็บชุดข้อมูลก่อนอัปเดตไว้ที่นี่ ถ้าอัปเดตแล้วผิดพลาด กดเรียกคืนเวอร์ชันเดิม
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="หมายเหตุชุดข้อมูลนี้" className="min-w-48 flex-1">
          <Input value={note} onChange={(e) => onNote(e.target.value)} placeholder="เช่น ก่อนทดลองแก้ใบงาน" />
        </Field>
        <Button type="button" disabled={busy} onClick={onPublish}>
          บันทึก {next}
        </Button>
      </div>
      {versions.length === 0 ? (
        <p className="text-sm text-muted">ยังไม่มีเวอร์ชันย้อนหลัง การเซฟงานครั้งถัดไปจะเก็บชุดก่อนอัปเดตนี้ให้อัตโนมัติ</p>
      ) : (
        <ul className="grid gap-2">
          {versions.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
              <div>
                <p className="font-medium">{row.name}</p>
                <p className="text-xs text-muted">
                  {new Date(row.at).toLocaleString("th-TH")} · งาน {row.jobCount} · ลูกค้า {row.customerCount}
                  {row.note ? ` · ${row.note}` : ""}
                </p>
              </div>
              <Button type="button" size="sm" variant="secondary" onClick={() => onRestore(row.id)}>
                เรียกคืน
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
