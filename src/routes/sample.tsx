import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { jobTypeLabel } from "@/lib/constants";
import { devUnlockFn } from "@/lib/dev";
import { baht, formatDate, jobActualRevenue } from "@/lib/format";
import { SEED_CUSTOMERS, SEED_JOBS, SEED_SHOP } from "@/lib/seed";
import { customerOf, searchJobs } from "@/lib/store";

export const Route = createFileRoute("/sample")({ component: SamplePage });

const TOKEN_KEY = "ouprom.dev.token";

function SamplePage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const rows = useMemo(() => searchJobs(SEED_JOBS, SEED_CUSTOMERS, q), [q]);

  useEffect(() => {
    setToken(sessionStorage.getItem(TOKEN_KEY) || "");
  }, []);

  function closeSample() {
    setQ("");
    void router.navigate({ to: "/dev" });
  }

  async function unlock(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const result = await devUnlockFn({ data: { password } });
      if (!result.ok) {
        toast.error(result.locked ? "ระงับชั่วคราว เพราะรหัสผิดหลายครั้ง" : "รหัสไม่ถูกต้อง");
        return;
      }
      sessionStorage.setItem(TOKEN_KEY, result.token);
      setToken(result.token);
      setPassword("");
    } catch {
      toast.error("ตรวจรหัสไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <div className="mx-auto grid max-w-md gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold">ข้อมูลตัวอย่าง</h1>
          <p className="mt-1 text-sm text-muted">ลิงก์นี้ล็อกไว้ ต้องใช้รหัส Developer ก่อนโหลดตัวอย่าง</p>
        </div>
        <Card className="grid gap-3 p-4">
          <form onSubmit={unlock} className="grid gap-3">
            <Field label="รหัส Developer">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            </Field>
            <Button type="submit" disabled={busy || !password}>
              ปลดล็อก
            </Button>
          </form>
        </Card>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-semibold">ตัวอย่าง {SEED_SHOP.name}</h1>
          <p className="mt-1 text-sm text-muted">ชุดนี้แยกจากร้านปัจจุบัน ไม่ถูกบันทึก ปิดหน้านี้แล้วหายทันที</p>
        </div>
        <Button type="button" variant="secondary" onClick={closeSample}>
          ปิดตัวอย่าง
        </Button>
      </div>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาในตัวอย่าง" />
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[36rem] text-sm">
          <tbody>
            {rows.map((job) => (
              <tr key={job.id} className="border-b border-border last:border-0">
                <td className="px-3 py-2">{formatDate(job.receivedAt)}</td>
                <td className="px-3 py-2">{job.plate}</td>
                <td className="px-3 py-2">{customerOf(job, SEED_CUSTOMERS)?.name || "—"}</td>
                <td className="px-3 py-2">{jobTypeLabel(job)}</td>
                <td className="px-3 py-2 text-right">{baht(jobActualRevenue(job))}</td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td className="px-3 py-6 text-muted" colSpan={5}>
                  ไม่พบในตัวอย่าง
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
