import { createServerFn } from "@tanstack/react-start";
import { APP_VERSION_CENTS } from "@/lib/app-version";

/** คืนเวอร์ชันที่เซิร์ฟเวอร์รันอยู่ ใช้เทียบกับเวอร์ชันในหน้าเว็บที่เปิดค้างไว้ ไม่อ่านหรือเขียนข้อมูลอู่ */
export const appVersionFn = createServerFn({ method: "GET" }).handler(async () => ({ cents: APP_VERSION_CENTS }));
