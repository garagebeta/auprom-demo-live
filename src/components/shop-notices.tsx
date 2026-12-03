import { useEffect, useMemo, useState } from "react";
import { currentActorHint, subscribeDeviceLabel } from "@/lib/device-label";
import { roleOfName } from "@/lib/history";
import { loadLocalPhoto } from "@/lib/local-photos";
import { crossJobPhotos, duplicateJobPairs, photoRefsOf } from "@/lib/shop-report";
import { retryShareLocalPhotos, useGarage } from "@/lib/store";

export function LocalPhotoBadge() {
  const jobs = useGarage((s) => s.jobs);
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const refs = useMemo(
    () => [...new Set(jobs.flatMap((job) => photoRefsOf(job)).filter((src) => src.startsWith("local:")))],
    [jobs],
  );

  useEffect(() => {
    let cancel = false;
    if (refs.length === 0) {
      setCount(0);
      return;
    }
    void (async () => {
      let found = 0;
      for (const src of refs) {
        const data = await loadLocalPhoto(src).catch(() => "");
        if (data.startsWith("data:image/")) found += 1;
      }
      if (!cancel) setCount(found);
    })();
    return () => {
      cancel = true;
    };
  }, [refs]);

  if (count === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 px-2 py-1.5 text-[11px]">
      <span>รูปยังไม่ขึ้นคลาวด์ {count} รูป</span>
      <button
        type="button"
        className="font-semibold underline"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          retryShareLocalPhotos();
          window.setTimeout(() => setBusy(false), 1500);
        }}
      >
        ลองอัปใหม่
      </button>
    </div>
  );
}

export function OwnerShopReport() {
  const shop = useGarage((s) => s.shop);
  const jobs = useGarage((s) => s.jobs);
  const [name, setName] = useState("");
  useEffect(() => {
    const read = () => setName(currentActorHint().staffName);
    read();
    return subscribeDeviceLabel(read);
  }, []);
  const role = roleOfName(shop, name);
  const pairs = useMemo(() => duplicateJobPairs(jobs), [jobs]);
  const shared = useMemo(() => crossJobPhotos(jobs), [jobs]);
  const sharedCount = shared.reduce((sum, row) => sum + row.count, 0);
  if (role !== "owner" && role !== "creator") return null;
  if (pairs.length === 0 && sharedCount === 0) return null;
  return (
    <div className="mb-4 grid gap-2 rounded-xl bg-warn/15 px-3 py-3 text-sm">
      {pairs.length > 0 ? (
        <div>
          <p className="font-semibold">พบเลขงานซ้ำ {pairs.length} คู่</p>
          <ul className="mt-1 grid gap-1 text-muted">
            {pairs.map((pair) => (
              <li key={pair.number}>
                {pair.number} · {pair.plates.join(" · ")}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {sharedCount > 0 ? (
        <details>
          <summary className="cursor-pointer font-semibold">รูปซ้ำข้ามงาน {sharedCount} รูป</summary>
          <ul className="mt-1 grid gap-1 text-muted">
            {shared.slice(0, 30).map((row) => (
              <li key={row.label}>
                {row.label} · {row.count} รูป
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
