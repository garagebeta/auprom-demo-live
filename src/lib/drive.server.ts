import { getConnectorAccessToken } from "@/lib/app-data/client.server";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getRequest } from "@tanstack/react-start/server";
import type { ShopOwner } from "@/lib/garage-cloud.server";
import { signingSecret, storageDownload, storageRemove, storageUpload } from "@/lib/object-storage.server";

export const SHOP_DRIVE_EMAIL = "drive.demo@test.invalid";
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file openid email";
const ROOT_NAME = "อู่พร้อม-รูป";
const FOLDER_MIME = "application/vnd.google-apps.folder";

type DriveLink = {
  email: string;
  refreshToken: string;
  rootFolderId: string;
  connectedAt: string;
};

type TokenCache = { access: string; exp: number };
const accessCache = new Map<string, TokenCache>();

function pathSafe(value: string): string {
  const safe = value.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (safe || "shop").slice(0, 120);
}

function linkPath(ownerKey: string): string {
  return `shops/${pathSafe(ownerKey)}/drive-link.json`;
}

export function driveClientConfigured(): boolean {
  return Boolean(process.env.GOOGLE_DRIVE_CLIENT_ID && process.env.GOOGLE_DRIVE_CLIENT_SECRET);
}

function clientId(): string {
  const id = process.env.GOOGLE_DRIVE_CLIENT_ID?.trim();
  if (!id) throw new Error("ยังตั้งค่าแอป Google ไม่ครบ จึงขอสิทธิ์ Drive ของอู่ไม่ได้");
  return id;
}

function clientSecret(): string {
  const secret = process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim();
  if (!secret) throw new Error("ยังตั้งค่าแอป Google ไม่ครบ จึงขอสิทธิ์ Drive ของอู่ไม่ได้");
  return secret;
}

export async function readDriveLink(owner: ShopOwner): Promise<DriveLink | null> {
  const raw = await storageDownload(linkPath(owner.ownerKey));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as DriveLink;
    if (!parsed.refreshToken || !parsed.rootFolderId) return null;
    return parsed;
  } catch {
    return null;
  }
}

const SHOP_ROOT_PATH = "drive/shop-root.json";
const KNOWN_ROOT_ID = "1dUgG09v3a1vafOIjbrBweo-9gV45RD_b";

type ShopRoot = {
  email: string;
  rootFolderId: string;
  rootName: string;
  connectedAt: string;
  via: "connector";
};

let shopRootCache: ShopRoot | undefined;

async function readShopRoot(): Promise<ShopRoot | null> {
  if (shopRootCache) return shopRootCache;
  const raw = await storageDownload(SHOP_ROOT_PATH);
  if (!raw) {
    shopRootCache = {
      email: SHOP_DRIVE_EMAIL,
      rootFolderId: KNOWN_ROOT_ID,
      rootName: ROOT_NAME,
      connectedAt: "2026-09-26T04:37:00.000Z",
      via: "connector",
    };
    return shopRootCache;
  }
  try {
    const parsed = JSON.parse(raw) as ShopRoot;
    if (parsed.via !== "connector" || !parsed.rootFolderId) return null;
    shopRootCache = parsed;
    return parsed;
  } catch {
    return null;
  }
}

export async function driveStatus(owner: ShopOwner): Promise<{
  configured: boolean;
  connected: boolean;
  email: string;
}> {
  const link = await readDriveLink(owner);
  if (link?.refreshToken) {
    return { configured: true, connected: true, email: link.email || SHOP_DRIVE_EMAIL };
  }
  const root = await readShopRoot();
  if (root) return { configured: true, connected: true, email: root.email || SHOP_DRIVE_EMAIL };
  return { configured: driveClientConfigured(), connected: false, email: "" };
}

const driveToken = new AsyncLocalStorage<string | null>();

async function connectorCall(tool: string, args: Record<string, unknown>) {
  const { callTool } = await import("@/lib/app-data/client.server");
  const { ConnectorType } = await import("@/lib/app-data/types");
  const token = driveToken.getStore();
  return callTool(tool, args, {
    connectorType: ConnectorType.GoogleDrive,
    ...(token ? { token } : {}),
  });
}

function asRecord(data: unknown): Record<string, unknown> {
  return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
}

function idFrom(data: unknown): string {
  const row = asRecord(data);
  const direct = row.folder_id || row.file_id || row.id;
  if (typeof direct === "string" && direct) return direct;
  const files = Array.isArray(row.files) ? row.files : [];
  for (const file of files) {
    const item = asRecord(file);
    const id = item.file_id || item.id;
    if (typeof id === "string" && id) return id;
  }
  return "";
}

const folderMemo = new Map<string, string>();

function rememberFolder(parentId: string, name: string, id: string): string {
  if (id) folderMemo.set(`${parentId}\n${name}`, id);
  return id;
}

function rememberedFolder(parentId: string, name: string): string {
  return folderMemo.get(`${parentId}\n${name}`) || "";
}

async function connectorFindOrCreate(parentId: string, name: string): Promise<string> {
  const cached = rememberedFolder(parentId, name);
  if (cached) return cached;
  const found = await connectorCall("google_drive_search", {
    exact_name: name,
    mime_type_filter: FOLDER_MIME,
    folder_id: parentId,
    max_results: 5,
  });
  if (found.ok) {
    const files = Array.isArray(asRecord(found.data).files) ? (asRecord(found.data).files as unknown[]) : [];
    for (const file of files) {
      const item = asRecord(file);
      if (item.name === name && typeof item.file_id === "string") return rememberFolder(parentId, name, item.file_id);
    }
  } else if (found.pending || found.loginRequired) {
    throw new Error("ยังเชื่อม Google Drive ของอู่ไม่พร้อม — โฟลเดอร์ใบงานยังไม่ถูกสร้าง");
  }
  const created = await connectorCall("google_drive_create_folder", {
    folder_name: name,
    parent_folder_id: parentId,
  });
  if (!created.ok || !idFrom(created.data)) {
    if (created.pending || created.loginRequired) {
      throw new Error("ยังเชื่อม Google Drive ของอู่ไม่พร้อม — โฟลเดอร์ใบงานยังไม่ถูกสร้าง");
    }
    throw new Error("สร้างโฟลเดอร์บน Google Drive ไม่สำเร็จ");
  }
  return rememberFolder(parentId, name, idFrom(created.data));
}

async function connectorFolderId(parentId: string, name: string): Promise<string> {
  const cached = rememberedFolder(parentId, name);
  if (cached) return cached;
  const found = await connectorCall("google_drive_search", {
    exact_name: name,
    mime_type_filter: FOLDER_MIME,
    folder_id: parentId,
    max_results: 5,
  });
  if (found.ok) {
    const files = Array.isArray(asRecord(found.data).files) ? (asRecord(found.data).files as unknown[]) : [];
    for (const file of files) {
      const item = asRecord(file);
      if (item.name === name && typeof item.file_id === "string") return rememberFolder(parentId, name, item.file_id);
    }
    return "";
  }
  if (found.pending || found.loginRequired) {
    throw new Error("ยังเชื่อม Google Drive ของอู่ไม่พร้อม — โฟลเดอร์ใบงานยังไม่ถูกสร้าง");
  }
  return "";
}

async function ensureConnectorJobFolder(
  rootId: string,
  job: { id?: string; jobNumber: string; plate: string; receivedAt: string; appointmentAt?: string; createdAt?: string; status: string },
  ownedByOthers: Set<string>,
): Promise<string> {
  const when = job.status === "queued" ? job.appointmentAt || job.createdAt || job.receivedAt : job.receivedAt || job.createdAt || "";
  const monthId = await connectorFindOrCreate(rootId, bangkokMonth(when));
  const plate = plateFolderName(job.plate);
  const plainId = await connectorFolderId(monthId, plate);
  if (!plainId) return connectorFindOrCreate(monthId, plate);
  if (!ownedByOthers.has(plainId)) return plainId;
  return connectorFindOrCreate(monthId, duplicateFolderName(job.plate, job.jobNumber));
}

function signState(payload: Record<string, string | number>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", signingSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function readState(state: string): { ownerKey: string; origin: string; exp: number } {
  const [body, sig] = state.split(".");
  if (!body || !sig) throw new Error("คำขอเชื่อม Drive ไม่ถูกต้อง");
  const expected = createHmac("sha256", signingSecret()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error("คำขอเชื่อม Drive ไม่ถูกต้อง");
  const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
    ownerKey?: string;
    origin?: string;
    exp?: number;
  };
  if (!parsed.ownerKey || !parsed.origin || !parsed.exp || parsed.exp < Date.now()) {
    throw new Error("คำขอเชื่อม Drive หมดอายุแล้ว กดเชื่อมใหม่");
  }
  return { ownerKey: parsed.ownerKey, origin: parsed.origin, exp: parsed.exp };
}

export function driveAuthUrl(owner: ShopOwner, origin: string): string {
  const url = new URL(origin);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("ที่อยู่แอปไม่ถูกต้อง");
  const redirect = `${url.origin}/api/drive/callback`;
  const state = signState({
    ownerKey: owner.ownerKey,
    origin: url.origin,
    exp: Date.now() + 10 * 60 * 1000,
    nonce: randomBytes(8).toString("hex"),
  });
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.searchParams.set("client_id", clientId());
  auth.searchParams.set("redirect_uri", redirect);
  auth.searchParams.set("response_type", "code");
  auth.searchParams.set("scope", DRIVE_SCOPE);
  auth.searchParams.set("access_type", "offline");
  auth.searchParams.set("prompt", "consent");
  auth.searchParams.set("include_granted_scopes", "false");
  auth.searchParams.set("login_hint", SHOP_DRIVE_EMAIL);
  auth.searchParams.set("state", state);
  return auth.toString();
}

async function googleToken(body: URLSearchParams): Promise<{ access_token: string; refresh_token?: string; expires_in?: number; id_token?: string }> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const text = await res.text();
  if (!res.ok) throw new Error("เชื่อม Google Drive ไม่สำเร็จ ลองกดเชื่อมใหม่");
  return JSON.parse(text) as { access_token: string; refresh_token?: string; expires_in?: number; id_token?: string };
}

function emailFromIdToken(idToken: string | undefined): string {
  if (!idToken) return "";
  const part = idToken.split(".")[1];
  if (!part) return "";
  try {
    const payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { email?: string };
    return (payload.email || "").trim().toLowerCase();
  } catch {
    return "";
  }
}

export async function finishDriveConnect(code: string, state: string): Promise<string> {
  const parsed = readState(state);
  const redirect = `${parsed.origin}/api/drive/callback`;
  const token = await googleToken(
    new URLSearchParams({
      code,
      client_id: clientId(),
      client_secret: clientSecret(),
      redirect_uri: redirect,
      grant_type: "authorization_code",
    }),
  );
  if (!token.refresh_token) throw new Error("Google ไม่ได้ให้สิทธิ์เก็บการเชื่อมต่อ กดเชื่อมใหม่แล้วยอมรับสิทธิ์ Drive");
  const email = emailFromIdToken(token.id_token) || SHOP_DRIVE_EMAIL;
  const owner = { ownerKey: parsed.ownerKey, userId: "", email };
  const access = token.access_token;
  const rootFolderId = await findOrCreateFolder(access, null, ROOT_NAME);
  const link: DriveLink = {
    email,
    refreshToken: token.refresh_token,
    rootFolderId,
    connectedAt: new Date().toISOString(),
  };
  await storageUpload(linkPath(owner.ownerKey), JSON.stringify(link));
  accessCache.set(owner.ownerKey, { access, exp: Date.now() + 50 * 60 * 1000 });
  return parsed.origin;
}

export async function disconnectDrive(owner: ShopOwner): Promise<void> {
  accessCache.delete(owner.ownerKey);
  await storageRemove(linkPath(owner.ownerKey));
  await storageUpload(SHOP_ROOT_PATH, JSON.stringify({ via: "off", email: "", rootFolderId: "", rootName: "", connectedAt: "" }));
}

async function accessToken(owner: ShopOwner, link: DriveLink): Promise<string> {
  const hit = accessCache.get(owner.ownerKey);
  if (hit && hit.exp > Date.now() + 30_000) return hit.access;
  const token = await googleToken(
    new URLSearchParams({
      client_id: clientId(),
      client_secret: clientSecret(),
      refresh_token: link.refreshToken,
      grant_type: "refresh_token",
    }),
  );
  accessCache.set(owner.ownerKey, { access: token.access_token, exp: Date.now() + 50 * 60 * 1000 });
  return token.access_token;
}

async function driveFetch(access: string, url: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${access}`);
  return fetch(url, { ...init, headers });
}

function escapeQuery(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function plateFolderName(plate: string): string {
  const clean = plate.replace(/\s+/g, "").replace(/[\\/:*?"<>|]/g, "").trim();
  return (clean || "ไม่ระบุ").slice(0, 40);
}

function duplicateFolderName(plate: string, jobNumber: string): string {
  const extra = safeFolder(jobNumber).replace(/\s+/g, "");
  return `${plateFolderName(plate)}_${extra || "งานซ้ำ"}`;
}

async function findFolder(access: string, parentId: string | null, name: string): Promise<string> {
  const cached = parentId ? rememberedFolder(parentId, name) : "";
  if (cached) return cached;
  const parent = parentId ? ` and '${escapeQuery(parentId)}' in parents` : " and 'root' in parents";
  const q = `name = '${escapeQuery(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false${parent}`;
  const listed = await driveFetch(
    access,
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5&spaces=drive`,
  );
  if (!listed.ok) throw new Error("หาโฟลเดอร์บน Google Drive ไม่ได้ — ยังไม่ได้สร้างโฟลเดอร์ใบงาน");
  const found = (await listed.json()) as { files?: Array<{ id?: string }> };
  const id = found.files?.find((file) => file.id)?.id || "";
  if (id && parentId) rememberFolder(parentId, name, id);
  return id;
}

async function findOrCreateFolder(access: string, parentId: string | null, name: string): Promise<string> {
  const existing = await findFolder(access, parentId, name);
  if (existing) return existing;
  const created = await driveFetch(access, "https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      mimeType: FOLDER_MIME,
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  if (!created.ok) throw new Error("สร้างโฟลเดอร์บน Google Drive ไม่สำเร็จ");
  const body = (await created.json()) as { id?: string };
  if (!body.id) throw new Error("สร้างโฟลเดอร์บน Google Drive ไม่สำเร็จ");
  if (parentId) rememberFolder(parentId, name, body.id);
  return body.id;
}

function bangkokMonth(iso: string): string {
  const date = new Date(iso);
  const when = Number.isNaN(date.getTime()) ? new Date() : date;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(when);
  const year = Number(parts.find((part) => part.type === "year")?.value || when.getFullYear());
  const month = parts.find((part) => part.type === "month")?.value || "01";
  return `${year + 543}-${month}`;
}

function safeFolder(value: string): string {
  const clean = value.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
  return (clean || "ไม่ระบุ").slice(0, 80);
}

export async function ensureJobFolder(
  owner: ShopOwner,
  job: { id?: string; jobNumber: string; plate: string; receivedAt: string; appointmentAt?: string; createdAt?: string; status: string },
  knownOthers?: Set<string>,
): Promise<string | null> {
  let ownedByOthers = knownOthers;
  if (!ownedByOthers) {
    const { loadGarageBlob } = await import("@/lib/garage-cloud.server");
    const blob = await loadGarageBlob(owner).catch(() => null);
    ownedByOthers = new Set(
      (blob?.jobs ?? [])
        .filter((row) => row.id !== job.id && row.driveFolderId)
        .map((row) => row.driveFolderId as string),
    );
  }
  const link = await readDriveLink(owner);
  if (link?.refreshToken) {
    const access = await accessToken(owner, link);
    const when = job.status === "queued" ? job.appointmentAt || job.createdAt || job.receivedAt : job.receivedAt || job.createdAt || "";
    const monthId = await findOrCreateFolder(access, link.rootFolderId, bangkokMonth(when));
    const plate = plateFolderName(job.plate);
    const plainId = await findFolder(access, monthId, plate);
    if (!plainId) return findOrCreateFolder(access, monthId, plate);
    if (!ownedByOthers.has(plainId)) return plainId;
    return findOrCreateFolder(access, monthId, duplicateFolderName(job.plate, job.jobNumber));
  }
  const root = await readShopRoot();
  if (!root) return null;
  try {
    return await ensureConnectorJobFolder(root.rootFolderId, job, ownedByOthers);
  } catch {
    return null;
  }
}

function dataUrlBytes(dataUrl: string): { mime: string; bytes: Buffer } {
  const match = /^data:([^;,]+);base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) throw new Error("รูปไม่ถูกต้อง จึงยังไม่ถูกบันทึก");
  const bytes = Buffer.from(match[2].replace(/\s/g, ""), "base64");
  if (bytes.length < 32 || bytes.length > 1_500_000) throw new Error("รูปใหญ่เกินไปหรือว่าง จึงยังไม่ถูกบันทึก");
  return { mime: match[1] || "image/jpeg", bytes };
}

async function uploadViaConnector(folderId: string, fileName: string, mime: string, bytes: Buffer): Promise<{ fileId: string; name: string; mime: string }> {
  const direct = await connectorCall("google_drive_upload_file", {
    file_name: fileName,
    folder_id: folderId,
    mime_type: mime,
    content_base64: bytes.toString("base64"),
  });
  const directId = direct.ok ? idFrom(direct.data) : "";
  if (directId) {
    const data = asRecord(direct.data);
    return {
      fileId: directId,
      name: typeof data.name === "string" && data.name ? data.name : fileName,
      mime: typeof data.mime_type === "string" && data.mime_type ? data.mime_type : mime,
    };
  }
  const stamp = `${Date.now()}-${randomBytes(4).toString("hex")}`;
  const queuedName = `${stamp}-${fileName.replace(/[^\w.\u0E00-\u0E7F-]+/g, "_")}`;
  try {
    const { mkdir, writeFile, rm } = await import("node:fs/promises");
    const dir = "/workspace/artifacts/ouprom-queue";
    await mkdir(dir, { recursive: true });
    await writeFile(`${dir}/${queuedName}`, bytes);
    const queued = await connectorCall("google_drive_upload_artifact", {
      artifact_path: `/ouprom-queue/${queuedName}`,
      file_name: fileName,
      folder_id: folderId,
      mime_type: mime,
    });
    await rm(`${dir}/${queuedName}`, { force: true }).catch(() => undefined);
    const queuedId = queued.ok ? idFrom(queued.data) : "";
    if (queuedId) {
      const data = asRecord(queued.data);
      return {
        fileId: queuedId,
        name: typeof data.name === "string" && data.name ? data.name : fileName,
        mime: typeof data.mime_type === "string" && data.mime_type ? data.mime_type : mime,
      };
    }
  } catch {
    /* the preview queue is not available on the deployed host */
  }
  throw new Error("อัปโหลดรูปขึ้น Google Drive ไม่สำเร็จ — รูปนี้ยังไม่ถูกบันทึก");
}

export async function uploadJobPhoto(
  owner: ShopOwner,
  job: { jobNumber: string; plate: string; receivedAt: string; appointmentAt?: string; createdAt?: string; status: string; driveFolderId?: string },
  name: string,
  dataUrl: string,
  otherFolderIds?: string[],
): Promise<{ driveFolderId: string; fileId: string; name: string; mime: string; at: string }> {
  const { mime, bytes } = dataUrlBytes(dataUrl);
  const safeName = safeFolder(name).replace(/\s/g, "-") || `รูป-${Date.now()}`;
  const fileName = safeName.includes(".") ? safeName : `${safeName}.jpg`;
  const link = await readDriveLink(owner);
  const known = otherFolderIds ? new Set(otherFolderIds) : undefined;
  const folderId = job.driveFolderId || (await ensureJobFolder(owner, job, known));
  if (!folderId) throw new Error("ยังไม่ได้เชื่อม Google Drive ของอู่ — รูปนี้ยังไม่ถูกบันทึก");
  if (!link?.refreshToken) {
    const saved = await uploadViaConnector(folderId, fileName, mime, bytes);
    return { driveFolderId: folderId, fileId: saved.fileId, name: saved.name, mime: saved.mime, at: new Date().toISOString() };
  }
  const access = await accessToken(owner, link);
  const boundary = `ouprom${randomBytes(8).toString("hex")}`;
  const meta = JSON.stringify({ name: fileName, parents: [folderId], mimeType: mime });
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  const res = await driveFetch(access, "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType", {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  if (!res.ok) throw new Error("อัปโหลดรูปขึ้น Google Drive ไม่สำเร็จ — รูปนี้ยังไม่ถูกบันทึก");
  const saved = (await res.json()) as { id?: string; name?: string; mimeType?: string };
  if (!saved.id) throw new Error("อัปโหลดรูปขึ้น Google Drive ไม่สำเร็จ — รูปนี้ยังไม่ถูกบันทึก");
  return {
    driveFolderId: folderId,
    fileId: saved.id,
    name: saved.name || fileName,
    mime: saved.mimeType || mime,
    at: new Date().toISOString(),
  };
}

async function driveAccess(owner: ShopOwner): Promise<string> {
  const link = await readDriveLink(owner);
  if (link?.refreshToken) return accessToken(owner, link);
  return driveToken.getStore() || getConnectorAccessToken() || "";
}

function imageMime(bytes: Buffer, header: string): string {
  const mime = header.split(";")[0].trim().toLowerCase();
  if (mime.startsWith("image/")) return mime;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49) return "image/webp";
  return "";
}

async function smallImage(url: string, access: string): Promise<string> {
  const headers: Array<Record<string, string> | undefined> = [undefined, { Authorization: `Bearer ${access}` }];
  for (const header of headers) {
    const img = await fetch(url, header ? { headers: header } : undefined);
    if (!img.ok) continue;
    const bytes = Buffer.from(await img.arrayBuffer());
    const mime = imageMime(bytes, img.headers.get("content-type") || "");
    if (!mime || bytes.length < 32 || bytes.length > 280_000) continue;
    return `data:${mime};base64,${bytes.toString("base64")}`;
  }
  return "";
}

async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  const len = Number(res.headers.get("content-length") || 0);
  if (len > max) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) {
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length >= 32 && bytes.length <= max ? bytes : null;
  }
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    total += step.value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(Buffer.from(step.value));
  }
  const bytes = Buffer.concat(chunks);
  return bytes.length >= 32 ? bytes : null;
}

async function connectorImage(fileId: string): Promise<string> {
  const read = await connectorCall("google_drive_read_file", { file_id: fileId });
  if (!read.ok) return "";
  const row = asRecord(read.data);
  const raw = row.content_base64 || row.base64 || row.data || row.content;
  if (typeof raw !== "string" || raw.length < 32) return "";
  const body = raw.startsWith("data:") ? raw.slice(raw.indexOf(",") + 1) : raw;
  const bytes = Buffer.from(body.replace(/\s/g, ""), "base64");
  if (bytes.length < 32 || bytes.length > 280_000) return "";
  const header = typeof row.mime_type === "string" ? row.mime_type : "";
  const mime = imageMime(bytes, header);
  if (!mime) return "";
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

async function thumbFor(access: string, fileId: string): Promise<string> {
  if (!access) return connectorImage(fileId);
  const meta = await driveFetch(
    access,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=thumbnailLink&supportsAllDrives=true`,
  );
  let link = "";
  if (meta.ok) {
    const data = (await meta.json()) as { thumbnailLink?: string };
    link = (data.thumbnailLink || "").replace(/=s\d+/, "=s320");
  }
  if (link) {
    const src = await smallImage(link, access);
    if (src) return src;
  }
  const built = await smallImage(`https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w320`, access);
  if (built) return built;
  return connectorImage(fileId);
}

export async function driveThumbLinks(owner: ShopOwner, ids: string[]): Promise<Record<string, string>> {
  const access = await driveAccess(owner);
  const found: Record<string, string> = {};
  const queue = ids.filter((fileId) => /^[a-zA-Z0-9_-]{8,}$/.test(fileId));
  let cursor = 0;
  async function one() {
    while (cursor < queue.length) {
      const fileId = queue[cursor];
      cursor += 1;
      try {
        const src = await thumbFor(access, fileId);
        if (src) found[fileId] = src;
      } catch {
        /* รูปนี้ไม่ขึ้น รูปอื่นยังแสดงได้ */
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, () => one()));
  return found;
}

export async function downloadDriveFile(owner: ShopOwner, fileId: string): Promise<string> {
  if (!/^[a-zA-Z0-9_-]{8,}$/.test(fileId)) return "";
  const access = await driveAccess(owner);
  if (access) {
    const res = await driveFetch(access, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`);
    if (res.ok) {
      const bytes = await readCapped(res, 1_500_000);
      const mime = bytes ? imageMime(bytes, res.headers.get("content-type") || "") : "";
      if (bytes && mime) return `data:${mime};base64,${bytes.toString("base64")}`;
    }
  }
  return connectorImage(fileId);
}

type DriveLedger = { ready: boolean; files: Record<string, string> };

function ledgerPath(owner: ShopOwner): string {
  return `shops/${pathSafe(owner.ownerKey)}/drive-ledger.json`;
}

async function readLedger(owner: ShopOwner): Promise<DriveLedger> {
  const raw = await storageDownload(ledgerPath(owner));
  if (!raw) return { ready: false, files: {} };
  try {
    const parsed = JSON.parse(raw) as DriveLedger;
    return { ready: parsed.ready === true, files: parsed.files ?? {} };
  } catch {
    return { ready: false, files: {} };
  }
}

async function writeLedger(owner: ShopOwner, ledger: DriveLedger): Promise<void> {
  await storageUpload(ledgerPath(owner), JSON.stringify(ledger));
}

function photoSlots(job: {
  id?: string;
  album?: string[];
  damages?: Array<{ area?: string; photos?: string[] }>;
}): Array<{ key: string; name: string; src: string }> {
  const slots: Array<{ key: string; name: string; src: string }> = [];
  const push = (src: string, area: string) => {
    if (!src) return;
    const n = String(slots.length + 1).padStart(2, "0");
    const key = src.startsWith("media:") || src.startsWith("drive:")
      ? `${job.id || "job"}:${src}`
      : `${job.id || "job"}:data:${createHash("sha256").update(src).digest("hex").slice(0, 20)}`;
    slots.push({ key, name: `${n}_${safeFolder(area)}`, src });
  };
  for (const src of job.album ?? []) push(src, "อัลบั้ม");
  for (const damage of job.damages ?? []) {
    for (const src of damage.photos ?? []) push(src, damage.area || "รูป");
  }
  return slots;
}

async function syncShopPhotos(owner: ShopOwner, hint?: SyncHint): Promise<void> {
  if (!hint) return;
  const { patchGarageBlob, readMedia } = await import("@/lib/garage-cloud.server");
  const ledger = await readLedger(owner);
  const job = hint.job;
  const seen = new Set<string>();
  const pending = photoSlots(job).filter((slot) => {
    if (!slot.src.startsWith("media:") || ledger.files[slot.key] || seen.has(slot.src)) return false;
    seen.add(slot.src);
    return true;
  });
  if (!pending.length) return;
  const ownedByOthers = new Set(hint.otherFolderIds);
  let folderId = job.driveFolderId || "";
  if (!folderId) {
    folderId = (await ensureJobFolder(owner, job, ownedByOthers)) || "";
    if (!folderId) return;
  }
  const swaps: Array<{ from: string; to: string }> = [];
  let ledgerDirty = false;
  for (const slot of pending) {
    const dataUrl = (await readMedia(owner, slot.src.slice(6))) || "";
    if (!dataUrl.startsWith("data:image/")) {
      ledger.files[slot.key] = "skip";
      ledgerDirty = true;
      continue;
    }
    const saved = await uploadJobPhoto(owner, { ...job, driveFolderId: folderId }, slot.name, dataUrl);
    ledger.files[slot.key] = saved.fileId;
    ledgerDirty = true;
    swaps.push({ from: slot.src, to: `drive:${saved.fileId}` });
    folderId = saved.driveFolderId || folderId;
  }
  if (ledgerDirty) await writeLedger(owner, ledger);
  if (!swaps.length && (job.driveFolderId || !folderId)) return;
  await patchGarageBlob(owner, (current) => ({
    ...current,
    jobs: current.jobs.map((row) => {
      if (row.id !== job.id) return row;
      let album = row.album ?? [];
      let damages = row.damages ?? [];
      for (const swap of swaps) {
        album = album.map((src) => (src === swap.from ? swap.to : src));
        damages = damages.map((damage) => ({
          ...damage,
          photos: (damage.photos ?? []).map((src) => (src === swap.from ? swap.to : src)),
        }));
      }
      return {
        ...row,
        driveFolderId: row.driveFolderId || folderId,
        album,
        damages,
      };
    }),
  })).catch(() => undefined);
}

type SyncJob = {
  id: string;
  jobNumber: string;
  plate: string;
  receivedAt: string;
  appointmentAt?: string;
  createdAt?: string;
  status: string;
  driveFolderId?: string;
  album?: string[];
  damages?: Array<{ area?: string; photos?: string[] }>;
};

type SyncHint = {
  jobId: string;
  job: SyncJob;
  otherFolderIds: string[];
};

const syncOwners = new Map<string, ShopOwner>();
const syncHints = new Map<string, SyncHint>();
const syncTokens = new Map<string, string | null>();
const syncWait = new Set<string>();
let syncing = false;

export function scheduleShopDriveSync(owner: ShopOwner, hint?: SyncHint): void {
  syncOwners.set(owner.ownerKey, owner);
  if (hint) syncHints.set(owner.ownerKey, hint);
  try {
    syncTokens.set(owner.ownerKey, getConnectorAccessToken());
  } catch {
    syncTokens.set(owner.ownerKey, null);
  }
  syncWait.add(owner.ownerKey);
  if (syncing) return;
  syncing = true;
  void (async () => {
    try {
      while (syncWait.size > 0) {
        const key = syncWait.values().next().value;
        if (!key) break;
        syncWait.delete(key);
        const who = syncOwners.get(key);
        if (!who) continue;
        const token = syncTokens.get(key) ?? null;
        const nextHint = syncHints.get(key);
        syncHints.delete(key);
        try {
          await driveToken.run(token, () => syncShopPhotos(who, nextHint));
        } catch {
          /* ใบงานถูกเซฟแล้ว — รอบหน้าจะส่งรูปที่ยังไม่ขึ้น Drive */
        }
      }
    } finally {
      syncing = false;
      if (syncWait.size > 0) {
        const key = syncWait.values().next().value;
        const who = key ? syncOwners.get(key) : undefined;
        if (who) scheduleShopDriveSync(who);
      }
    }
  })();
}

export function callbackOrigin(fallback: string): string {
  try {
    const request = getRequest();
    const forwarded = request.headers.get("x-forwarded-proto");
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
    if (host) return `${forwarded || "https"}://${host.split(",")[0].trim()}`;
  } catch {
    /* use the browser origin passed into the callback */
  }
  return fallback;
}
