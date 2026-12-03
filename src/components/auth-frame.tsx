import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { flushPendingSaves, useGarage } from "@/lib/store";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";

function BootScreen({ stuck }: { stuck?: boolean }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-bg text-foreground">
      <div className="grid justify-items-center gap-3 px-6 text-center">
        <div className="size-10 animate-pulse rounded-lg bg-surface-2" />
        <p className="text-sm text-muted">กำลังตรวจการเข้าสู่ระบบ…</p>
        {stuck ? (
          <div className="grid gap-2">
            <Button variant="secondary" onClick={() => window.location.assign("/login")}>
              ไปหน้าเข้าสู่ระบบ
            </Button>
            <Button variant="ghost" onClick={() => window.location.reload()}>
              โหลดใหม่
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function AuthFrame({ children }: { children: ReactNode }) {
  const { user, isPending } = useCurrentUserState();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const hydrate = useGarage((s) => s.hydrateFromServer);
  const hydrated = useGarage((s) => s.hydrated);
  const userId = user?.id;
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    if (!userId) return;
    void hydrate({ force: true });
  }, [userId, hydrate]);

  useEffect(() => {
    if (!userId) return;
    let lastPull = Date.now();
    const onVisible = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastPull < 30_000) return;
      lastPull = now;
      void hydrate();
    };
    const onHide = () => {
      void flushPendingSaves();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onHide();
      else onVisible();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    const timer = window.setInterval(onVisible, 60_000);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
      window.clearInterval(timer);
    };
  }, [userId, hydrate]);

  useEffect(() => {
    if (hydrated && !isPending) {
      setStuck(false);
      return;
    }
    const id = window.setTimeout(() => setStuck(true), 10000);
    return () => window.clearTimeout(id);
  }, [hydrated, isPending]);

  if (pathname === "/login" || pathname === "/benz") return <>{children}</>;
  if (isPending) return <BootScreen stuck={stuck} />;
  if (!user) return <RedirectToSignIn />;

  return <AppShell>{children}</AppShell>;
}
