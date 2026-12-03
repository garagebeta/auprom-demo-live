import { MONEY_PAY_OPTIONS, jobMoneyPayStatus, type MoneyPayStatus } from "@/lib/format";
import type { Job } from "@/lib/types";
import { cn } from "@/lib/utils";
const PAY_COLOR: Record<MoneyPayStatus, { on: string; off: string; accent: string }> = {
  due: {
    on: "bg-[#c4121a] text-white",
    off: "bg-[#f8d6d4] text-[#8f1d18]",
    accent: "accent-[#c4121a]",
  },
  paid: {
    on: "bg-[#1f7a3a] text-white",
    off: "bg-[#d7f0df] text-[#14612c]",
    accent: "accent-[#1f7a3a]",
  },
  partial: {
    on: "bg-[#f5c518] text-black",
    off: "bg-[#fff3c4] text-[#6b5200]",
    accent: "accent-[#d4a200]",
  },
};

export function MoneyPayEditor({
  job,
  onChange,
  dense,
  prominent,
}: {
  job: Job;
  onChange: (patch: { moneyPayStatus: MoneyPayStatus; moneyNote?: string }) => void;
  dense?: boolean;
  prominent?: boolean;
}) {
  const status = jobMoneyPayStatus(job);
  return (
    <div className={cn("grid gap-1", dense ? "min-w-0" : "min-w-52 gap-2")}>
      <div className="flex flex-wrap gap-1">
        {MONEY_PAY_OPTIONS.map((option) => {
          const on = status === option.id;
          const tone = PAY_COLOR[option.id];
          return (
            <label
              key={option.id}
              className={cn(
                "flex cursor-pointer items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold",
                on ? tone.on : "bg-surface-2 text-foreground",
              )}
            >
              <input
                type="checkbox"
                className={cn("size-3.5", on && tone.accent)}
                checked={on}
                onChange={() => onChange({ moneyPayStatus: option.id, moneyNote: job.moneyNote || "" })}
              />
              {option.label}
            </label>
          );
        })}
      </div>
      {prominent ? (
        <textarea
          value={job.moneyNote || ""}
          rows={2}
          onChange={(event) => onChange({ moneyPayStatus: status, moneyNote: event.target.value })}
          placeholder="หมายเหตุ"
          className="min-h-16 w-full rounded-lg border border-black bg-white px-2 py-1 text-xl leading-snug font-semibold text-black"
        />
      ) : (
        <input
          value={job.moneyNote || ""}
          onChange={(event) => onChange({ moneyPayStatus: status, moneyNote: event.target.value })}
          placeholder="หมายเหตุการเงิน"
          className="h-8 rounded-lg border border-border bg-surface px-2 text-xs"
        />
      )}
    </div>
  );
}
