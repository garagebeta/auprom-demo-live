import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input, NativeSelect } from "@/components/ui/input";
import { clearCachedAccess } from "@/lib/access";
import { addBranchFn, addStaffFn, chooseGarageFn, createGarageFn, listMyGaragesFn, listTeamFn } from "@/lib/tenant-fns";
import { ROLES, type Role } from "@/lib/tenant/tenant";
import type { GaragePicker, TeamView } from "@/lib/tenant-admin.server";

export const Route = createFileRoute("/garages")({ component: GaragesPage });

const ROLE_LABEL: Record<Role, string> = {
  owner: "เจ้าของ",
  manager: "ผู้จัดการ",
  creator: "ผู้สร้างระบบ",
  accountant: "บัญชี",
  advisor: "เสมียน (ที่ปรึกษา)",
  qc_inspector: "ผู้ตรวจ QC",
  mechanic: "ช่าง",
  contractor: "ผู้รับเหมา",
  viewer: "ผู้ชม",
};

/** หน้าเลือกอู่หลังล็อกอิน — โดเมนเดียว ไม่ต้องใช้ wildcard : เลือกแล้วจำไว้ใน cookie และตรวจสิทธิ์ซ้ำทุกคำขอ */
function GaragesPage() {
  const navigate = useNavigate();
  const [picker, setPicker] = useState<GaragePicker | null>(null);
  const [busy, setBusy] = useState(false);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [staffEmail, setStaffEmail] = useState("");
  const [staffRole, setStaffRole] = useState<Role>("advisor");
  const [staffBranch, setStaffBranch] = useState("");
  const [team, setTeam] = useState<TeamView | null>(null);
  const [branchCode, setBranchCode] = useState("");
  const [branchName, setBranchName] = useState("");

  useEffect(() => {
    void listMyGaragesFn()
      .then(setPicker)
      .catch(() => toast.error("โหลดรายชื่ออู่ไม่สำเร็จ"));
  }, []);

  const activeGarageId = picker?.activeGarageId ?? null;
  async function reloadTeam(garageId: string) {
    try {
      setTeam(await listTeamFn({ data: { garageId } }));
    } catch {
      setTeam(null);
    }
  }
  useEffect(() => {
    if (activeGarageId) void reloadTeam(activeGarageId);
  }, [activeGarageId]);

  async function saveMember(email: string, role: Role, branchId: string | null, active: boolean) {
    if (!activeGarageId) return;
    setBusy(true);
    try {
      await addStaffFn({ data: { garageId: activeGarageId, email, role, branchId, active } });
      toast.success("บันทึกสิทธิ์แล้ว");
      await reloadTeam(activeGarageId);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "บันทึกสิทธิ์ไม่ได้ — ต้องเป็นเจ้าของอู่นี้");
    } finally {
      setBusy(false);
    }
  }

  async function addBranch(event: FormEvent) {
    event.preventDefault();
    if (!activeGarageId) return;
    setBusy(true);
    try {
      await addBranchFn({ data: { garageId: activeGarageId, code: branchCode, name: branchName } });
      toast.success("เพิ่มสาขาแล้ว");
      setBranchCode("");
      setBranchName("");
      await reloadTeam(activeGarageId);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "เพิ่มสาขาไม่ได้");
    } finally {
      setBusy(false);
    }
  }

  async function choose(garageId: string) {
    setBusy(true);
    try {
      await chooseGarageFn({ data: { garageId } });
      // ล้างข้อมูลที่จำไว้ของอู่เดิมบนเครื่อง แล้วโหลดใหม่ทั้งหน้า
      clearCachedAccess();
      try {
        window.localStorage.removeItem("ouprom-demo-cache-v1");
      } catch {
        /* ignore */
      }
      window.location.assign("/");
    } catch {
      toast.error("เลือกอู่ไม่ได้ — บัญชีนี้ไม่มีสิทธิ์ในอู่นี้");
      setBusy(false);
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const ref = await createGarageFn({ data: { slug, name, ownerEmail: ownerEmail || undefined } });
      toast.success(`สร้างอู่ ${ref.name} แล้ว`);
      setSlug("");
      setName("");
      setOwnerEmail("");
      setPicker(await listMyGaragesFn());
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "สร้างอู่ไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function addStaff(event: FormEvent) {
    event.preventDefault();
    if (!picker?.activeGarageId) return;
    setBusy(true);
    try {
      await addStaffFn({
        data: { garageId: picker.activeGarageId, email: staffEmail, role: staffRole, branchId: staffBranch || null },
      });
      toast.success("เพิ่มพนักงานแล้ว");
      setStaffEmail("");
      await reloadTeam(picker.activeGarageId);
    } catch {
      toast.error("เพิ่มพนักงานไม่ได้ — ต้องเป็นเจ้าของอู่นี้ และอีเมลต้องถูกต้อง");
    } finally {
      setBusy(false);
    }
  }

  if (!picker) return <p className="p-6 text-sm text-muted">กำลังโหลด…</p>;

  if (picker.legacy) {
    return (
      <Card className="mx-auto grid max-w-lg gap-3 p-6">
        <h1 className="font-display text-2xl font-semibold">อู่ของคุณ</h1>
        <p className="text-sm text-muted">บัญชีนี้ใช้งานแบบอู่เดียว ไม่ต้องเลือกอู่</p>
        <Button onClick={() => void navigate({ to: "/" })}>เข้าใช้งาน</Button>
        {picker.platformAdmin ? <CreateForm {...{ slug, setSlug, name, setName, ownerEmail, setOwnerEmail, busy, create }} /> : null}
      </Card>
    );
  }

  return (
    <div className="mx-auto grid max-w-2xl gap-4 p-4">
      <header>
        <h1 className="font-display text-3xl font-semibold">เลือกอู่</h1>
        <p className="mt-1 text-sm text-muted">บัญชีเดียวเข้าได้หลายอู่ เลือกอู่ที่จะทำงานตอนนี้</p>
      </header>
      {picker.garages.length === 0 ? (
        <Card className="p-4 text-sm text-muted">บัญชีนี้ยังไม่มีสิทธิ์ในอู่ใด ให้ผู้ดูแลระบบหรือเจ้าของอู่เพิ่มสิทธิ์ให้</Card>
      ) : (
        <ul className="grid gap-2">
          {picker.garages.map((g) => (
            <li key={g.garageId}>
              <Card className="flex items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-semibold">{g.name || g.slug || g.garageId}</p>
                  {g.garageId === picker.activeGarageId ? <p className="text-xs text-muted">กำลังใช้งาน</p> : null}
                </div>
                <Button disabled={busy} onClick={() => void choose(g.garageId)}>
                  เข้าอู่นี้
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {picker.activeGarageId ? (
        <Card className="grid gap-3 p-4">
          <h2 className="font-display font-semibold">เพิ่มพนักงานในอู่ที่ใช้งานอยู่ (เจ้าของอู่เท่านั้น)</h2>
          <form className="grid gap-3 sm:grid-cols-4" onSubmit={addStaff}>
            <Field label="อีเมล"><Input value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)} required /></Field>
            <Field label="บทบาท">
              <NativeSelect value={staffRole} onChange={(e) => setStaffRole(e.target.value as Role)}>
                {ROLES.filter((r) => r !== "owner").map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </NativeSelect>
            </Field>
            {team?.enabled ? (
              <Field label="สาขา">
                <NativeSelect value={staffBranch} onChange={(e) => setStaffBranch(e.target.value)}>
                  <option value="">ทุกสาขา</option>
                  {team.branches.map((b) => <option key={b.branchId} value={b.branchId}>{b.name}</option>)}
                </NativeSelect>
              </Field>
            ) : null}
            <div className="flex items-end"><Button type="submit" disabled={busy}>เพิ่ม</Button></div>
          </form>
        </Card>
      ) : null}
      {picker.activeGarageId && team?.enabled ? (
        <TeamCard team={team} busy={busy} onSave={saveMember} />
      ) : null}
      {picker.activeGarageId && team?.enabled ? (
        <Card className="grid gap-3 p-4">
          <h2 className="font-display font-semibold">สาขา</h2>
          <ul className="grid gap-1 text-sm">
            {team.branches.map((b) => (
              <li key={b.branchId} className="flex justify-between rounded-md border border-border px-3 py-2">
                <span>{b.name}</span>
                <span className="text-muted">{b.code}{b.isMain ? " · สาขาหลัก" : ""}{b.active ? "" : " · ปิด"}</span>
              </li>
            ))}
          </ul>
          <form className="grid gap-3 sm:grid-cols-3" onSubmit={addBranch}>
            <Field label="รหัสสาขา (A-Z 0-9)"><Input value={branchCode} onChange={(e) => setBranchCode(e.target.value)} required /></Field>
            <Field label="ชื่อสาขา"><Input value={branchName} onChange={(e) => setBranchName(e.target.value)} required /></Field>
            <div className="flex items-end"><Button type="submit" disabled={busy}>เพิ่มสาขา</Button></div>
          </form>
          <p className="text-xs text-muted">เพิ่มสาขาได้เฉพาะเจ้าของ ผู้จัดการ และผู้สร้างระบบ (ตรวจโดยฐานข้อมูล)</p>
        </Card>
      ) : null}
      {picker.platformAdmin ? <Card className="p-4"><CreateForm {...{ slug, setSlug, name, setName, ownerEmail, setOwnerEmail, busy, create }} /></Card> : null}
    </div>
  );
}

function CreateForm(props: {
  slug: string; setSlug: (v: string) => void; name: string; setName: (v: string) => void;
  ownerEmail: string; setOwnerEmail: (v: string) => void; busy: boolean; create: (e: FormEvent) => void;
}) {
  return (
    <form className="grid gap-3 sm:grid-cols-3" onSubmit={props.create}>
      <h2 className="font-display font-semibold sm:col-span-3">สร้างอู่ใหม่ (ผู้ดูแลระบบเท่านั้น)</h2>
      <Field label="ชื่ออู่"><Input value={props.name} onChange={(e) => props.setName(e.target.value)} required /></Field>
      <Field label="ชื่อย่อ (a-z 0-9 -)"><Input value={props.slug} onChange={(e) => props.setSlug(e.target.value)} required /></Field>
      <Field label="อีเมลเจ้าของอู่"><Input value={props.ownerEmail} onChange={(e) => props.setOwnerEmail(e.target.value)} placeholder="ว่าง = ตัวเอง" /></Field>
      <div className="sm:col-span-3"><Button type="submit" disabled={props.busy}>สร้างอู่</Button></div>
    </form>
  );
}

function TeamCard(props: {
  team: TeamView;
  busy: boolean;
  onSave: (email: string, role: Role, branchId: string | null, active: boolean) => void;
}) {
  const branchName = (id: string | null) => (id ? props.team.branches.find((b) => b.branchId === id)?.name ?? "สาขา" : "ทุกสาขา");
  return (
    <Card className="grid gap-3 p-4">
      <h2 className="font-display font-semibold">ทีมงานและสิทธิ์ ({props.team.members.length})</h2>
      <ul className="grid gap-2 text-sm">
        {props.team.members.map((m) => (
          <li key={`${m.email}-${m.role}`} className="grid gap-2 rounded-md border border-border px-3 py-2 sm:grid-cols-[1fr_auto_auto_auto] sm:items-center">
            <span className="break-all">{m.email}</span>
            {m.role === "owner" ? (
              <span className="text-muted">{ROLE_LABEL.owner} · {branchName(m.branchId)}</span>
            ) : (
              <>
                <NativeSelect
                  aria-label="บทบาท"
                  value={m.role}
                  disabled={props.busy}
                  onChange={(e) => props.onSave(m.email, e.target.value as Role, m.branchId, m.active)}
                >
                  {ROLES.filter((r) => r !== "owner").map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </NativeSelect>
                <NativeSelect
                  aria-label="สาขา"
                  value={m.branchId ?? ""}
                  disabled={props.busy}
                  onChange={(e) => props.onSave(m.email, m.role, e.target.value || null, m.active)}
                >
                  <option value="">ทุกสาขา</option>
                  {props.team.branches.map((b) => <option key={b.branchId} value={b.branchId}>{b.name}</option>)}
                </NativeSelect>
                <Button
                  variant="outline"
                  disabled={props.busy}
                  onClick={() => props.onSave(m.email, m.role, m.branchId, !m.active)}
                >
                  {m.active ? "ระงับ" : "เปิดใช้"}
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">แก้สิทธิ์ได้เฉพาะเจ้าของอู่ (ตรวจโดยฐานข้อมูล) — รายชื่อช่าง/เสมียนที่ใช้ในใบงานแก้ได้ที่หน้า ตั้งค่าอู่</p>
    </Card>
  );
}
