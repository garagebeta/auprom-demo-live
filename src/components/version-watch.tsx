import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { APP_VERSION_CENTS } from "@/lib/app-version";
import { appVersionFn } from "@/lib/app-version-check";

const CHECK_EVERY_MS = 5 * 60 * 1000;
const AUTO_RELOAD_AFTER_HIDDEN_MS = 60 * 1000;

/**
 * เช็กว่าเซิร์ฟเวอร์อัปเดตเวอร์ชันแล้วหรือยัง (ทุก 5 นาที และตอนกลับมาที่แท็บ)
 * ถ้าเวอร์ชันไม่ตรง: แสดงปุ่ม "โหลดใหม่" และถ้าแท็บถูกพับไว้เกิน 1 นาทีแล้วกลับมา จะโหลดใหม่ให้เอง
 * (ตอนพับแท็บไว้นาน งานที่พิมพ์ค้างถูกบันทึกไปแล้ว)
 */
export function VersionWatch() {
  const outdated = useRef(false);
  const hiddenAt = useRef(0);

  useEffect(() => {
    let stopped = false;
    const check = async () => {
      if (stopped || outdated.current) return;
      try {
        const res = await appVersionFn();
        if (typeof res?.cents === "number" && res.cents !== APP_VERSION_CENTS) {
          outdated.current = true;
          toast("ระบบอัปเดตเวอร์ชันใหม่แล้ว", {
            id: "app-version-outdated",
            duration: Infinity,
            description: "กดโหลดใหม่เพื่อใช้เวอร์ชันล่าสุด",
            action: { label: "โหลดใหม่", onClick: () => window.location.reload() },
          });
        }
      } catch {
        /* เน็ตหลุดหรือเซิร์ฟเวอร์กำลังอัปเดต ลองใหม่รอบหน้า */
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt.current = Date.now();
        return;
      }
      if (outdated.current && hiddenAt.current && Date.now() - hiddenAt.current >= AUTO_RELOAD_AFTER_HIDDEN_MS) {
        window.location.reload();
        return;
      }
      void check();
    };
    const first = window.setTimeout(() => void check(), 15_000);
    const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);

  return null;
}
