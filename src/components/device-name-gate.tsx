import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import { saveDeviceSeatFn } from "@/lib/dev";
import {
  deviceClientId,
  deviceDisplayName,
  devicePromptOpen,
  readDeviceLabel,
  saveDeviceLabel,
  skipDeviceLabel,
  subscribeDeviceLabel,
  type DeviceLabel,
} from "@/lib/device-label";
import { useGarage } from "@/lib/store";

const EDIT_EVENT = "ouprom-device-edit";

export function requestDeviceNameEdit() {
  window.dispatchEvent(new Event(EDIT_EVENT));
}

function unique(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of list) {
    const next = name.trim();
    if (!next || seen.has(next)) continue;
    seen.add(next);
    out.push(next);
  }
  return out;
}

export function DeviceNameGate() {
  const user = useCurrentUser();
  const accountId = user?.id || "";
  const shop = useGarage((s) => s.shop);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [nick, setNick] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    const sync = () => setOpen(devicePromptOpen(accountId));
    sync();
    const off = subscribeDeviceLabel(sync);
    const onEdit = () => {
      if (readDeviceLabel(accountId)) return;
      setName("");
      setNick("");
      setPassword("");
      setOpen(true);
    };
    window.addEventListener(EDIT_EVENT, onEdit);
    return () => {
      off();
      window.removeEventListener(EDIT_EVENT, onEdit);
    };
  }, [accountId]);

  if (!accountId) return null;

  const creators = unique(shop.creators ?? []);
  const owners = unique((shop.owners ?? []).filter((item) => !creators.includes(item)));
  const managers = unique((shop.managers ?? []).filter((item) => !creators.includes(item) && !owners.includes(item)));
  const accountants = unique((shop.accountants ?? []).filter((item) => !creators.includes(item) && !owners.includes(item) && !managers.includes(item)));
  const clerks = unique([...(shop.advisors ?? []), ...(shop.qcInspectors ?? [])].filter((item) => !creators.includes(item) && !owners.includes(item) && !managers.includes(item) && !accountants.includes(item)));
  const taken = new Set([...creators, ...owners, ...managers, ...accountants, ...clerks]);
  const techs = unique([...(shop.mechanics ?? []), ...(shop.contractors ?? [])].filter((item) => !taken.has(item)));
  const groups = [
    ["ผู้สร้าง", creators],
    ["เจ้าของ", owners],
    ["ผู้จัดการ", managers],
    ["บัญชี", accountants],
    ["เสมียน", clerks],
    ["ช่าง", techs],
  ] as const;

  return (
    <>
      {open ? (
        <div className="fixed inset-0 z-[60] grid place-items-end bg-black/40 p-3 md:place-items-center">
          <form
            className="grid max-h-[85dvh] w-full max-w-lg gap-3 overflow-y-auto rounded-2xl bg-surface p-4 shadow-border"
            onSubmit={(event) => {
              event.preventDefault();
              const picked = name.trim();
              if (!picked || busy) return;
              const creator = creators.includes(picked);
              if (creator && !password.trim()) {
                toast.error("ชื่อผู้สร้างต้องใส่รหัสเดียวกับเมนู Developer");
                return;
              }
              setBusy(true);
              void saveDeviceSeatFn({
                data: { deviceId: deviceClientId(accountId), name: picked, nick, password },
              })
                .then((result) => {
                  if (!result.ok) {
                    if (result.reason === "needPassword") toast.error("ชื่อผู้สร้างต้องใส่รหัสเดียวกับเมนู Developer");
                    else if (result.reason === "password") toast.error("รหัสไม่ถูกต้อง");
                    else if (result.reason === "blocked") toast.error("ระงับชั่วคราว เพราะรหัสผิดหลายครั้ง");
                    else if (result.reason === "locked-name" && result.seat) {
                      saveDeviceLabel(accountId, result.seat, true);
                      setOpen(false);
                      toast.message("เครื่องนี้จำชื่อไว้แล้ว");
                    } else toast.error("บันทึกชื่อไม่สำเร็จ");
                    return;
                  }
                  saveDeviceLabel(accountId, result.seat, true);
                  setPassword("");
                  setOpen(false);
                  toast.success("จำชื่อเครื่องนี้แล้ว");
                })
                .catch(() => {
                  if (creator) toast.error("บันทึกชื่อผู้สร้างไม่สำเร็จ");
                  else {
                    saveDeviceLabel(accountId, { name: picked, nick }, true);
                    setOpen(false);
                    toast.message("จำชื่อไว้บนเครื่องนี้แล้ว");
                  }
                })
                .finally(() => setBusy(false));
            }}
          >
            <div>
              <h2 className="font-display text-xl font-semibold">เครื่องนี้เป็นของใคร?</h2>
              <p className="mt-1 text-sm text-muted">กดบันทึกแล้วระบบจำชื่อไว้กับ IP ของเครื่องนี้ ไม่ต้องเลือกซ้ำ เปลี่ยนทีหลังได้เฉพาะผู้สร้างในเมนู Developer</p>
            </div>
            {groups.map(([title, names]) => (
              <section key={title} className="grid gap-2">
                <p className="text-sm font-medium">{title}</p>
                {names.length === 0 ? (
                  <p className="text-sm text-muted">ยังไม่มีรายชื่อ — เพิ่มได้ที่ตั้งค่าอู่</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {names.map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={name === item ? "rounded-full bg-primary px-3 py-1.5 text-sm text-primary-foreground" : "rounded-full bg-surface-2 px-3 py-1.5 text-sm"}
                        onClick={() => setName(item)}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            ))}
            <label className="grid gap-1 text-sm">
              ชื่อเล่นของเครื่อง (ไม่บังคับ)
              <Input value={nick} onChange={(event) => setNick(event.target.value)} />
            </label>
            {creators.includes(name) ? (
              <label className="grid gap-1 text-sm">
                รหัสผู้สร้าง
                <Input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
                <span className="text-xs text-muted">ผู้สร้างเอ และผู้สร้างบี ต้องใช้รหัสเดียวกับเมนู Developer จึงจะได้สิทธิ์ผู้สร้าง</span>
              </label>
            ) : null}
            <p className="text-xs text-muted">บันทึกแล้วชื่อนี้ล็อกกับเครื่อง เปลี่ยนเองไม่ได้</p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy || !name.trim() || (creators.includes(name) && !password.trim())}>
                {busy ? "กำลังบันทึก" : "บันทึกชื่อเครื่องนี้"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  skipDeviceLabel(accountId);
                  setOpen(false);
                }}
              >
                ไว้ทีหลัง
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}

export function DeviceNameButton({ compact = false }: { compact?: boolean }) {
  const user = useCurrentUser();
  const accountId = user?.id || "";
  const [label, setLabel] = useState<DeviceLabel | null>(null);
  useEffect(() => {
    if (!accountId) return;
    const sync = () => setLabel(readDeviceLabel(accountId));
    sync();
    return subscribeDeviceLabel(sync);
  }, [accountId]);
  if (!accountId) return null;
  return (
    <button
      type="button"
      className={compact ? "max-w-36 truncate rounded-lg px-2 text-left text-[11px] text-muted" : "w-full rounded-lg px-2 py-1 text-left text-xs text-muted hover:bg-surface-2"}
      onClick={() => {
        if (label) return;
        requestDeviceNameEdit();
      }}
    >
      {label ? `ใช้งานโดย: ${deviceDisplayName(label)}` : "ยังไม่ระบุชื่อ · เลือก"}
    </button>
  );
}
