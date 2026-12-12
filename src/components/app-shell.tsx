import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  CalendarClock,
  ClipboardList,
  Cloud,
  Images,
  LayoutDashboard,
  Plus,
  Settings,
  Sheet as SheetIcon,
  Users,
  Package,
  BarChart3,
  BookOpen,
  ReceiptText,
  History,
  Building2,
  Wallet,
} from "lucide-react";
import type { GarageAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
import { useGarage } from "@/lib/store";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import { UserButton } from "@/lib/auth/gates";
import { PhotoUploadGuard } from "@/components/photo-upload-guard";
import { QueueAlerts } from "@/components/queue-alerts";
import { QcAlertPopup } from "@/components/qc-alert-popup";
import { DeviceNameButton, DeviceNameGate } from "@/components/device-name-gate";
import { LocalPhotoBadge, OwnerShopReport } from "@/components/shop-notices";
import { recordAccessFn, loadDeviceSeatFn, saveDeviceSeatFn } from "@/lib/device-seats";
import { clearDeviceLabel, deviceClientId, deviceDisplayName, markDeviceSeatChecked, readDeviceLabel, saveDeviceLabel, subscribeDeviceLabel } from "@/lib/device-label";

type DockLink = {
  kind: "link";
  to: "/" | "/board" | "/intake" | "/queue" | "/albums" | "/sheet" | "/reports" | "/history" | "/stock";
  label: string;
  short: string;
  icon: typeof LayoutDashboard;
  primary?: boolean;
};
type DockItem = DockLink | { kind: "finance" };

const SIDE_NAV: DockItem[] = [
  { kind: "link", to: "/", label: "หน้าหลัก", short: "หน้าหลัก", icon: LayoutDashboard },
  { kind: "link", to: "/board", label: "งานซ่อม", short: "งานซ่อม", icon: ClipboardList },
  { kind: "link", to: "/queue", label: "นัดคิว", short: "นัดคิว", icon: CalendarClock },
  { kind: "link", to: "/albums", label: "อัลบั้ม", short: "อัลบั้ม", icon: Images },
  { kind: "link", to: "/intake", label: "รับรถ", short: "รับรถ", icon: Plus, primary: true },
  { kind: "link", to: "/sheet", label: "ชีต", short: "ชีต", icon: SheetIcon },
  { kind: "link", to: "/reports", label: "รายงาน", short: "รายงาน", icon: BarChart3 },
  { kind: "link", to: "/history", label: "ประวัติการแก้ไข", short: "ประวัติ", icon: History },
  { kind: "finance" },
  { kind: "link", to: "/stock", label: "ตัดสต็อก-อะไหล่", short: "สต็อก", icon: Package },
];

function seesBooks(access: GarageAccess): boolean {
  return access.tenant ? access.booksRead === true : true;
}

function navActive(to: string, pathname: string): boolean {
  return to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);
}

function slotActive(item: DockItem, pathname: string): boolean {
  if (item.kind === "finance") return navActive("/accounts", pathname) || navActive("/billing", pathname);
  return navActive(item.to, pathname);
}

function FinanceDock({
  active,
  pathname,
  showBooks,
  showTax,
}: {
  active: boolean;
  pathname: string;
  showBooks: boolean;
  showTax: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const booksOn = navActive("/accounts", pathname);
  const taxOn = navActive("/billing", pathname);
  return (
    <div ref={box} className="finance-slot">
      <button
        type="button"
        className={cn("dock-item", active && "is-active")}
        aria-label="การเงิน"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="dock-icon">
          <Wallet />
        </span>
        <span className="dock-label">การเงิน</span>
      </button>
      {open ? (
        <div className="finance-menu" role="menu" aria-label="เลือกงานการเงิน">
          {showBooks ? (
            <Link role="menuitem" to="/accounts" aria-current={booksOn ? "page" : undefined} onClick={() => setOpen(false)}>
              <BookOpen className="size-4" />
              บัญชี
            </Link>
          ) : null}
          {showTax ? (
            <Link role="menuitem" to="/billing" aria-current={taxOn ? "page" : undefined} onClick={() => setOpen(false)}>
              <ReceiptText className="size-4" />
              เอกสารภาษี
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={className}
      aria-hidden="true"
      fill="none"
    >
      <rect width="32" height="32" rx="8" fill="currentColor" />
      <path
        d="M7 19.5h18l-1.4-4.2a2 2 0 0 0-1.9-1.3H14l-2.2-2.4H8.8A1.8 1.8 0 0 0 7 13.4v6.1Z"
        fill="var(--color-primary-foreground)"
      />
      <circle cx="11" cy="20.2" r="1.6" fill="var(--color-primary)" />
      <circle cx="21.5" cy="20.2" r="1.6" fill="var(--color-primary)" />
    </svg>
  );
}

function CloudSync({ compact }: { compact?: boolean }) {
  const hydrate = useGarage((s) => s.hydrateFromServer);
  const syncing = useGarage((s) => s.syncing);
  const hydrated = useGarage((s) => s.hydrated);
  const jobs = useGarage((s) => s.jobs.length);
  const user = useCurrentUser();
  const label = jobs > 0 ? `${jobs} งาน` : !hydrated || syncing ? "กำลังโหลดงาน" : "0 งาน";
  return (
    <button
      type="button"
      onClick={() => void hydrate({ force: true })}
      className={cn(
        "flex items-center gap-1.5 rounded-lg text-muted transition-colors duration-[var(--motion-quick)] hover:bg-surface-2 hover:text-foreground",
        compact ? "size-11 justify-center" : "h-9 px-2 text-[11px] font-medium",
      )}
      aria-label="ซิงก์ข้อมูลจากคลาวด์"
      title={
        user?.primaryEmail
          ? `บัญชี ${user.primaryEmail} · ${jobs} งานในคลาวด์`
          : "ดึงข้อมูลล่าสุดจากคลาวด์ — ต้องเป็นอีเมลเดียวกันทุกเครื่อง"
      }
    >
      <Cloud className={cn("size-4", syncing && "animate-pulse")} />
      {compact ? null : <span>{label}</span>}
    </button>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const access = useGarage((s) => s.access);
  // ช่าง/ผู้รับเหมา (ไม่มีสิทธิ์อ่านสต็อก) ไม่เห็นเมนูสต็อกเลย
  // การเงิน: เลือกบัญชี (เจ้าของ/ผู้จัดการ/บัญชี) หรือเอกสารภาษี (บทบาทที่เห็นเงิน) คนละหน้า
  const showBooks = seesBooks(access);
  const showTax = access.acctRead === true;
  const nav = SIDE_NAV.filter((item) => {
    if (item.kind === "finance") return showBooks || showTax;
    if (item.to === "/stock") return access.stockRead;
    return true;
  });
  const shop = useGarage((s) => s.shop);
  const cloudNote = useGarage((s) => s.cloudNote);
  const user = useCurrentUser();

  useEffect(() => {
    if (!user) return;
    let stop = false;
    sessionStorage.setItem("ouprom.accountId", user.id);
    const deviceId = deviceClientId(user.id);
    const send = () => {
      const who = deviceDisplayName(readDeviceLabel(user.id));
      void recordAccessFn({ data: { who, deviceId } }).catch(() => undefined);
    };
    void (async () => {
      try {
        const loaded = await loadDeviceSeatFn({ data: { deviceId } });
        if (stop) return;
        if (loaded.seat?.name) {
          const current = readDeviceLabel(user.id);
          if (current?.name !== loaded.seat.name || (current?.nick || "") !== (loaded.seat.nick || "")) {
            saveDeviceLabel(user.id, { name: loaded.seat.name, nick: loaded.seat.nick || "" }, true);
          }
        } else {
          const local = readDeviceLabel(user.id);
          if (local?.name) {
            const saved = await saveDeviceSeatFn({
              data: { deviceId, name: local.name, nick: local.nick },
            });
            if (!stop && !saved.ok && saved.reason === "creatorOnly") clearDeviceLabel(user.id);
            if (!stop && !saved.ok && saved.reason === "locked-name" && saved.seat) {
              saveDeviceLabel(user.id, { name: saved.seat.name, nick: saved.seat.nick || "" }, true);
            }
          }
        }
      } catch {
        /* เปิดงานต่อได้ แม้ยังจำชื่อจากเซิร์ฟเวอร์ไม่ได้ */
      } finally {
        if (!stop) {
          markDeviceSeatChecked();
          send();
        }
      }
    })();
    const off = subscribeDeviceLabel(() => {
      if (!stop) send();
    });
    return () => {
      stop = true;
      off();
    };
  }, [user]);

  return (
    <div className="min-h-dvh bg-bg text-foreground">
      <PhotoUploadGuard />
      {cloudNote ? (
        <div className="bg-surface-2 px-4 py-2 text-center text-sm text-danger">{cloudNote}</div>
      ) : null}
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-border bg-bg/90 px-4 py-2.5 backdrop-blur-sm">
        <Link to="/" className="flex min-w-0 items-center gap-2">
          <LogoMark className="size-8 shrink-0 text-primary" />
          <span className="min-w-0">
            <span className="font-display block truncate font-semibold leading-none">{shop.name}</span>
            <span className="mt-1 block truncate text-[11px] text-muted">{user?.primaryEmail || "ระบบงานอู่ซ่อม"}</span>
          </span>
        </Link>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <DeviceNameButton compact />
          <QueueAlerts compact />
          <CloudSync compact />
          {access.tenant ? (
            <Link to="/garages" className={cn("head-icon", navActive("/garages", pathname) && "is-active")} aria-label="สลับอู่">
              <Building2 className="size-5" />
              <span className="dock-tip">สลับอู่</span>
            </Link>
          ) : null}
          <Link to="/customers" className={cn("head-icon", navActive("/customers", pathname) && "is-active")} aria-label="ลูกค้า">
            <Users className="size-5" />
            <span className="dock-tip">ลูกค้า</span>
          </Link>
          <Link to="/settings" className={cn("head-icon", navActive("/settings", pathname) && "is-active")} aria-label="ตั้งค่าอู่">
            <Settings className="size-5" />
            <span className="dock-tip">ตั้งค่าอู่</span>
          </Link>
          <div className="max-w-[9.5rem] overflow-hidden">
            <UserButton />
          </div>
        </div>
      </header>

      <QcAlertPopup />
      <DeviceNameGate />
      <main>
        <div
          className={cn(
            "mx-auto w-full py-5 pb-24",
            pathname.startsWith("/print")
              ? "max-w-none px-1.5"
              : pathname === "/reports" ||
            pathname === "/accounts" ||
            pathname === "/" ||
            pathname === "/board" ||
            pathname === "/queue" ||
            pathname === "/intake" ||
            pathname === "/albums" ||
            pathname === "/sheet" ||
            pathname === "/history" ||
            pathname === "/stock"
              ? "max-w-none px-3 md:px-5"
              : "max-w-6xl px-4 md:px-8",
          )}
        >
          <LocalPhotoBadge />
          <OwnerShopReport />
          {children}
        </div>
      </main>

      <nav className="dock" aria-label="เมนูหลัก">
        <div className="dock-shell">
          <span
            className="dock-indicator"
            style={{
              width: `calc((100% - 0.56rem) / ${nav.length})`,
              transform: `translateX(${Math.max(0, nav.findIndex((item) => slotActive(item, pathname))) * 100}%)`,
            }}
          />
          <ul className="dock-row">
            {nav.map((item) => {
              const active = slotActive(item, pathname);
              if (item.kind === "finance") {
                return (
                  <li key="finance" className="contents">
                    <FinanceDock active={active} pathname={pathname} showBooks={showBooks} showTax={showTax} />
                  </li>
                );
              }
              const Icon = item.icon;
              return (
                <li key={item.to} className="contents">
                  <Link
                    to={item.to}
                    aria-label={item.label}
                    aria-current={active ? "page" : undefined}
                    className={cn("dock-item", active && "is-active", item.primary && "is-primary")}
                  >
                    <span className="dock-icon">
                      <Icon />
                    </span>
                    <span className="dock-label">{item.short}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </nav>
    </div>
  );
}
