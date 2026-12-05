// TLS ของการต่อฐานข้อมูล: โฮสต์ระยะไกลต้องตรวจสอบใบรับรอง (verify-full) เสมอ
// ไม่ยอมโหมด no-verify/disable กับโฮสต์ที่ไม่ใช่เครื่องตัวเอง
// CA เริ่มต้น: certs/prod-ca-2021.crt ใน repo (ใบสาธารณะ) + ชุดที่ระบบเชื่อถือ; ทับด้วย PGSSLROOTCERT ได้
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import tls from "node:tls";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const BUNDLED_CA_PATH = join(ROOT, "certs", "prod-ca-2021.crt");

// ใบสาธารณะชุดเดียวกับ certs/prod-ca-2021.crt — ฝังไว้เผื่อตอนรันไฟล์ข้างนอกไม่ถูกคัดลอกมาด้วย
export const BUNDLED_CA_PEM = `-----BEGIN CERTIFICATE-----
MIIDxDCCAqygAwIBAgIUbLxMod62P2ktCiAkxnKJwtE9VPYwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIxMDQyODEwNTY1M1oXDTMxMDQyNjEwNTY1M1ow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqQXW
QyHOB+qR2GJobCq/CBmQ40G0oDmCC3mzVnn8sv4XNeWtE5XcEL0uVih7Jo4Dkx1Q
DmGHBH1zDfgs2qXiLb6xpw/CKQPypZW1JssOTMIfQppNQ87K75Ya0p25Y3ePS2t2
GtvHxNjUV6kjOZjEn2yWEcBdpOVCUYBVFBNMB4YBHkNRDa/+S4uywAoaTWnCJLUi
cvTlHmMw6xSQQn1UfRQHk50DMCEJ7Cy1RxrZJrkXXRP3LqQL2ijJ6F4yMfh+Gyb4
O4XajoVj/+R4GwywKYrrS8PrSNtwxr5StlQO8zIQUSMiq26wM8mgELFlS/32Uclt
NaQ1xBRizkzpZct9DwIDAQABo2AwXjALBgNVHQ8EBAMCAQYwHQYDVR0OBBYEFKjX
uXY32CztkhImng4yJNUtaUYsMB8GA1UdIwQYMBaAFKjXuXY32CztkhImng4yJNUt
aUYsMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAB8spzNn+4VU
tVxbdMaX+39Z50sc7uATmus16jmmHjhIHz+l/9GlJ5KqAMOx26mPZgfzG7oneL2b
VW+WgYUkTT3XEPFWnTp2RJwQao8/tYPXWEJDc0WVQHrpmnWOFKU/d3MqBgBm5y+6
jB81TU/RG2rVerPDWP+1MMcNNy0491CTL5XQZ7JfDJJ9CCmXSdtTl4uUQnSuv/Qx
Cea13BX2ZgJc7Au30vihLhub52De4P/4gonKsNHYdbWjg7OWKwNv/zitGDVDB9Y2
CMTyZKG3XEu5Ghl1LEnI3QmEKsqaCLv12BnVjbkSeZsMnevJPs1Ye6TjjJwdik5P
o/bKiIz+Fq8=
-----END CERTIFICATE-----
`;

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

/** @param {string} [path] */
function readPem(path) {
  try {
    if (path && existsSync(path)) {
      const t = readFileSync(path, "utf8");
      if (t.includes("BEGIN CERTIFICATE")) return t;
    }
  } catch {
    /* ไฟล์อ่านไม่ได้ — ใช้ใบที่ฝังไว้ */
  }
  return "";
}

/** @param {NodeJS.ProcessEnv} [env] */
function loadCa(env = process.env) {
  const parts = [];
  const extra = typeof env.PGSSLROOTCERT === "string" ? env.PGSSLROOTCERT.trim() : "";
  if (extra) parts.push(readPem(extra));
  parts.push(readPem(BUNDLED_CA_PATH));
  parts.push(readPem(join(process.cwd(), "certs", "prod-ca-2021.crt")));
  parts.push(BUNDLED_CA_PEM);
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
  const ssl = pgSslFor(connectionString, env);
  let url = connectionString;
  if (ssl) {
    // ตัด sslmode จาก URL เพื่อให้ไดรเวอร์ใช้ค่า ssl ที่เราส่ง (มีใบ CA) ไม่ถูกทับด้วยโหมดใน URL
    const u = parseDbUrl(connectionString);
    if (u.searchParams.has("sslmode")) {
      try {
        const u2 = new URL(connectionString);
        u2.searchParams.delete("sslmode");
        url = u2.toString();
      } catch {
        url = connectionString;
      }
    }
  }
  return { connectionString: url, ssl, ...extra };
}
