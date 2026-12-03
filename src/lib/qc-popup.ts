export function qcPopupStorageKey(accountId: string): string {
  return `ouprom.qcPopup.v1.${accountId || "shop"}`;
}

export function qcPopupEventId(jobId: string, enteredAt: string, overdue: boolean): string {
  return `${jobId}:${overdue ? "overdue" : "enter"}:${enteredAt || "na"}`;
}

function readIds(accountId: string): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(qcPopupStorageKey(accountId)) || "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function qcPopupDismissed(accountId: string, eventId: string): boolean {
  return readIds(accountId).includes(eventId);
}

export function dismissQcPopup(accountId: string, eventId: string): void {
  if (typeof localStorage === "undefined") return;
  const next = [...new Set([...readIds(accountId), eventId])].slice(-200);
  localStorage.setItem(qcPopupStorageKey(accountId), JSON.stringify(next));
}

export function qcNotifyStorageKey(accountId: string): string {
  return `ouprom.qcNotify.v1.${accountId || "shop"}`;
}

export function qcNotifySeen(accountId: string, key: string): boolean {
  if (typeof localStorage === "undefined") return false;
  return readNotify(accountId).includes(key);
}

export function rememberQcNotify(accountId: string, key: string): void {
  if (typeof localStorage === "undefined") return;
  const next = [...new Set([...readNotify(accountId), key])].slice(-200);
  localStorage.setItem(qcNotifyStorageKey(accountId), JSON.stringify(next));
}

function readNotify(accountId: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(qcNotifyStorageKey(accountId)) || "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}
