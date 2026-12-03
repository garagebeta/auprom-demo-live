/** ระดับความเสียหาย (ERP 1.04): แสดงเฉพาะตัวอักษร A/B/C/D · สีเขียว → เหลือง → ส้ม → แดง
 *  พิมพ์ขาวดำยังแยกได้: พื้นเข้มขึ้นตามระดับ + ขอบหนาขึ้นที่ C/D + ตัวอักษรอยู่เสมอ */
import { SEV_CLASS } from "@/lib/severity";
import type { DamageSeverity } from "@/lib/types";
import { cn } from "@/lib/utils";

export function SeverityBadge({ level, prefix, className, testId }: { level: DamageSeverity; prefix?: string; className?: string; testId?: string }) {
  const pill = (
    <span className={cn("sev-badge", SEV_CLASS[level], !prefix && className)} data-testid={prefix ? undefined : testId} data-level={level} aria-label={`ระดับความเสียหาย ${level}`}>
      {level}
    </span>
  );
  if (!prefix) return pill;
  return (
    <span className={cn("sev-wrap", className)} data-testid={testId} data-level={level}>
      <span className="sev-prefix">{prefix}</span>
      {pill}
    </span>
  );
}
