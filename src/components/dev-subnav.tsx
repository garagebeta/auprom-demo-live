import { Link, useRouterState } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

export const DEV_TOKEN_KEY = "ouprom.dev.token";

export function DevSubnav() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const items = [
    { to: "/dev" as const, label: "Developer" },
    { to: "/settings" as const, label: "ตั้งค่าอู่" },
  ];
  return (
    <nav className="mt-3 flex w-fit gap-1 rounded-xl bg-surface-2 p-1" aria-label="เมนูย่อย Developer">
      {items.map((item) => {
        const active = pathname === item.to || pathname.startsWith(`${item.to}/`);
        return (
          <Link
            key={item.to}
            to={item.to}
            className={cn(
              "rounded-lg px-3 py-2 text-sm font-semibold",
              active ? "bg-surface text-foreground shadow-border" : "text-muted",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
