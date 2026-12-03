export type DeviceLabel = { name: string; nick: string };

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeDeviceLabel(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function rememberedKey(accountId: string) {
  return `ouprom.deviceName.v1.${accountId || "shop"}`;
}

function sessionKey(accountId: string) {
  return `ouprom.deviceName.session.v1.${accountId || "shop"}`;
}

function skipKey(accountId: string) {
  return `ouprom.deviceName.skip.v1.${accountId || "shop"}`;
}

function readJson(raw: string | null): DeviceLabel | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { name?: string; nick?: string };
    const name = (parsed.name || "").trim();
    if (!name) return null;
    return { name, nick: (parsed.nick || "").trim() };
  } catch {
    return null;
  }
}

export function readDeviceLabel(accountId: string): DeviceLabel | null {
  if (typeof localStorage === "undefined") return null;
  return readJson(localStorage.getItem(rememberedKey(accountId))) || readJson(sessionStorage.getItem(sessionKey(accountId)));
}

export function devicePromptOpen(accountId: string): boolean {
  if (typeof sessionStorage === "undefined") return false;
  if (!seatChecked) return false;
  if (readDeviceLabel(accountId)) return false;
  return sessionStorage.getItem(skipKey(accountId)) !== "1";
}

export function saveDeviceLabel(accountId: string, label: DeviceLabel, remember = true): void {
  const payload = JSON.stringify({ name: label.name.trim(), nick: label.nick.trim() });
  if (remember) {
    localStorage.setItem(rememberedKey(accountId), payload);
    sessionStorage.removeItem(sessionKey(accountId));
  } else {
    localStorage.removeItem(rememberedKey(accountId));
    sessionStorage.setItem(sessionKey(accountId), payload);
  }
  sessionStorage.removeItem(skipKey(accountId));
  emit();
}

export function clearDeviceLabel(accountId: string): void {
  localStorage.removeItem(rememberedKey(accountId));
  sessionStorage.removeItem(sessionKey(accountId));
  sessionStorage.removeItem(skipKey(accountId));
  emit();
}

let seatChecked = false;

export function deviceSeatChecked(): boolean {
  return seatChecked;
}

export function markDeviceSeatChecked(): void {
  seatChecked = true;
  emit();
}

export function skipDeviceLabel(accountId: string): void {
  sessionStorage.setItem(skipKey(accountId), "1");
  emit();
}

export function currentActorHint(): { staffName: string; deviceLabel: string; deviceId: string } {
  if (typeof sessionStorage === "undefined") return { staffName: "", deviceLabel: "", deviceId: "" };
  const accountId = sessionStorage.getItem("ouprom.accountId") || "";
  const label = accountId ? readDeviceLabel(accountId) : null;
  return {
    staffName: label?.name || "",
    deviceLabel: label?.nick || "",
    deviceId: accountId ? deviceClientId(accountId) : "",
  };
}

export function deviceDisplayName(label: DeviceLabel | null): string {
  if (!label) return "";
  return label.nick ? `${label.name} (${label.nick})` : label.name;
}

export function deviceClientId(accountId: string): string {
  const key = `ouprom.deviceId.v1.${accountId || "shop"}`;
  const current = localStorage.getItem(key);
  if (current) return current;
  const next = crypto.randomUUID();
  localStorage.setItem(key, next);
  return next;
}
