import type { ErrorComponentProps } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { recordBug } from "@/lib/dev-log";

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "ลองโหลดหน้าใหม่ หรือกลับไปหน้าหลัก";
}

export function AppErrorComponent({ error }: ErrorComponentProps) {
  useEffect(() => {
    const message = errorMessage(error);
    const detail = error instanceof Error ? error.stack || "" : "";
    recordBug({ kind: "error", message, detail });
  }, [error]);
  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-6 text-center text-foreground">
      <div className="grid max-w-md justify-items-center gap-3">
        <span className="text-danger" aria-hidden="true">
          <TriangleAlert className="size-10" strokeWidth={2} />
        </span>
        <h1 className="font-display text-lg font-semibold">หน้านี้สะดุดชั่วคราว</h1>
        <p className="text-sm break-words text-muted">{errorMessage(error)}</p>
        <button
          type="button"
          className="mt-2 h-11 rounded-[calc(var(--radius)-2px)] bg-primary px-4 text-sm font-medium text-primary-foreground"
          onClick={() => window.location.assign("/")}
        >
          กลับหน้าหลัก
        </button>
      </div>
    </main>
  );
}
