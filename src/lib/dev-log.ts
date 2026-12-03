export type DevBug = {
  id: string;
  at: string;
  kind: "error" | "rejection" | "note";
  message: string;
  detail: string;
};

const KEY = "ouprom.dev.bugs";
const MAX = 40;

export function readBugs(): DevBug[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "[]") as DevBug[];
    return Array.isArray(parsed) ? parsed.filter((row) => row && typeof row.message === "string") : [];
  } catch {
    return [];
  }
}

export function recordBug(input: Omit<DevBug, "id" | "at">) {
  if (typeof localStorage === "undefined") return;
  const message = input.message.replace(/\s+/g, " ").trim().slice(0, 400);
  if (!message) return;
  const bugs = readBugs();
  const recent = bugs[0];
  if (recent?.message === message && Date.now() - Date.parse(recent.at) < 15000) return;
  const next: DevBug[] = [
    {
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      kind: input.kind,
      message,
      detail: input.detail.slice(0, 1200),
    },
    ...bugs,
  ].slice(0, MAX);
  localStorage.setItem(KEY, JSON.stringify(next));
  window.dispatchEvent(new Event("ouprom-bugs"));
}

export function clearBugs() {
  localStorage.removeItem(KEY);
  window.dispatchEvent(new Event("ouprom-bugs"));
}

export function installBugCapture() {
  if (typeof window === "undefined") return;
  const flag = window as Window & { __oupromBugs?: boolean };
  if (flag.__oupromBugs) return;
  flag.__oupromBugs = true;
  window.addEventListener("error", (event) => {
    recordBug({
      kind: "error",
      message: event.message || "สคริปต์ขัดข้อง",
      detail: `${event.filename || ""}:${event.lineno || 0}:${event.colno || 0}`,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    const message = reason instanceof Error ? reason.message : String(reason ?? "promise rejected");
    const detail = reason instanceof Error ? reason.stack || "" : "";
    recordBug({ kind: "rejection", message, detail });
  });
}
