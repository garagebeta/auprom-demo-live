import { useBlocker } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";
import { photoUploadBusy, usePhotoUploadBusy } from "@/lib/photo-upload-busy";

const LEAVE_WARNING = "ยังอัปโหลดรูปไม่เสร็จ ถ้าปิดหรือออกจากหน้านี้ รูปที่ยังอัปไม่ครบจะไม่ถูกบันทึกในใบงาน";

export function PhotoUploadGuard() {
  const busy = usePhotoUploadBusy();
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const shouldBlockFn = useCallback(() => {
    if (!busyRef.current) return false;
    return true;
  }, []);
  const enableBeforeUnload = useCallback(() => photoUploadBusy(), []);
  const blocker = useBlocker({
    shouldBlockFn,
    enableBeforeUnload,
    withResolver: true,
  });

  useEffect(() => {
    if (blocker.status !== "blocked") return;
    const leave = window.confirm(LEAVE_WARNING);
    if (leave) blocker.proceed();
    else blocker.reset();
  }, [blocker.status]);

  return busy ? <p className="sr-only">{LEAVE_WARNING}</p> : null;
}
