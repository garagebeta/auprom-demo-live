// TLS ของการต่อฐานข้อมูล: โฮสต์ระยะไกลต้องตรวจสอบใบรับรอง (verify-full) เสมอ
// ไม่ยอมโหมด no-verify/disable กับโฮสต์ที่ไม่ใช่เครื่องตัวเอง
// CA เริ่มต้น: certs/prod-ca-2021.crt ใน repo (ใบสาธารณะ) + ชุดที่ระบบเชื่อถือ; ทับด้วย PGSSLROOTCERT ได้
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import tls from "node:tls";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const BUNDLED_CA_PATH = join(ROOT, "certs", "prod-ca-2021.crt");

/** @param {string} connectionString */
function parseDbUrl(connectionString) {
  try {
    return new URL(connectionString);
  } catch {
    try {
      return new URL(connectionString.replace(/^(postgres(?:ql)?):\/\/([^/@]*)@\//, "$1://$2@localhost/"));
    } catch {
      throw new Error("DATABASE_URL ไม่ถูกต้อง");
    }
  }
}

/** @param {string} [hostname] @param {string} [hostParam] */
export function isLocalDbHost(hostname, hostParam = "") {
  const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  const p = String(hostParam || "").toLowerCase();
  const names = [h, p].filter(Boolean);
  if (names.length === 0) return true;
  return names.every(
    (n) =>
      n === "localhost" ||
      n === "127.0.0.1" ||
      n === "::1" ||
      n === "0.0.0.0" ||
      n.startsWith("/") ||
      n.endsWith(".local"),
  );
}

/** @param {NodeJS.ProcessEnv} [env] */
function loadCa(env = process.env) {
  const parts = [];
  const extra = typeof env.PGSSLROOTCERT === "string" ? env.PGSSLROOTCERT.trim() : "";
  if (extra && existsSync(extra)) parts.push(readFileSync(extra, "utf8"));
  if (existsSync(BUNDLED_CA_PATH)) parts.push(readFileSync(BUNDLED_CA_PATH, "utf8"));
  if (Array.isArray(tls.rootCertificates)) parts.push(...tls.rootCertificates);
  return parts.filter((c) => c && c.includes("BEGIN CERTIFICATE"));
}

/** คืนค่า ssl ของ pg หรือ undefined (ต่อเครื่องตัวเองไม่บังคับ TLS) — ไม่โยน connection string ทิ้งไปใน error */
/** @param {string} connectionString @param {NodeJS.ProcessEnv} [env] */
export function pgSslFor(connectionString, env = process.env) {
  const u = parseDbUrl(connectionString);
  const hostParam = u.searchParams.get("host") || "";
  if (isLocalDbHost(u.hostname, hostParam)) {
    const mode = (u.searchParams.get("sslmode") || "").toLowerCase();
    if (!mode || mode === "disable" || mode === "allow" || mode === "prefer") return undefined;
  }
  const ca = loadCa(env);
  if (ca.length === 0) throw new Error("ไม่พบใบ CA สำหรับตรวจสอบ TLS ของฐานข้อมูล");
  return {
    rejectUnauthorized: true,
    ca,
    servername: u.hostname || undefined,
  };
}

/** URL ที่ใช้ต่อ: โฮสต์ระยะไกลบังคับ sslmode=verify-full (ทับ no-verify) */
/** @param {string} connectionString */
export function hardenedDatabaseUrl(connectionString) {
  try {
    const u = parseDbUrl(connectionString);
    const hostParam = u.searchParams.get("host") || "";
    if (isLocalDbHost(u.hostname, hostParam)) return connectionString;
    // ตั้งจาก URL ต้นทางโดยไม่ผ่าน toString() เพื่อไม่เปลี่ยนรหัสที่ถูก encode ไว้แล้วเกินจำเป็น
    const u2 = new URL(connectionString);
    u2.searchParams.set("sslmode", "verify-full");
    return u2.toString();
  } catch {
    throw new Error("DATABASE_URL ไม่ถูกต้อง");
  }
}

/** @param {string} connectionString @param {Record<string, unknown>} [extra] @param {NodeJS.ProcessEnv} [env] */
export function pgConnectOptions(connectionString, extra = {}, env = process.env) {
  const url = hardenedDatabaseUrl(connectionString);
  return { connectionString: url, ssl: pgSslFor(url, env), ...extra };
}
