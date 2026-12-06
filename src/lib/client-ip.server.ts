import { getRequest } from "@tanstack/react-start/server";

/** IP ของผู้เรียก (จาก proxy header) — ใช้บันทึกประวัติ/การเข้าใช้ ; server-only */
export function clientIp(): string {
  const request = getRequest();
  if (!request) return "ไม่ทราบ";
  const header =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for") ||
    "";
  const ip = header.split(",")[0]?.trim() || "ไม่ทราบ";
  return ip.slice(0, 64);
}
