import { useEffect, useState } from "react";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { IN_NETWORK_INSURERS, isInNetworkInsurer } from "@/lib/constants";
import { cn } from "@/lib/utils";

export function InsurerPicker({
  value,
  onChange,
  suggestions = [],
}: {
  value: string;
  onChange: (company: string) => void;
  suggestions?: string[];
}) {
  const [mode, setMode] = useState<"in" | "out">(value.trim() && !isInNetworkInsurer(value) ? "out" : "in");

  useEffect(() => {
    if (!value.trim()) return;
    setMode(isInNetworkInsurer(value) ? "in" : "out");
  }, [value]);

  const quick = suggestions
    .map((name) => name.trim())
    .filter((name, i, all) => name && !isInNetworkInsurer(name) && all.indexOf(name) === i && name !== value.trim());

  function chooseMode(next: "in" | "out") {
    setMode(next);
    if (next === "in") onChange(isInNetworkInsurer(value) ? value : IN_NETWORK_INSURERS[0]);
    else if (isInNetworkInsurer(value)) onChange("");
  }

  return (
    <div className="col-span-full grid gap-3">
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            ["in", "ในเครือ"],
            ["out", "นอกเครือ"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => chooseMode(id)}
            className={cn(
              "h-11 rounded-lg text-sm font-medium shadow-border",
              mode === id ? "bg-primary text-primary-foreground" : "bg-surface text-muted",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === "in" ? (
        <div className="grid grid-cols-2 gap-2">
          {IN_NETWORK_INSURERS.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => onChange(name)}
              className={cn(
                "h-12 rounded-lg px-2 text-sm font-medium shadow-border",
                value === name ? "bg-primary text-primary-foreground" : "bg-surface text-foreground",
              )}
            >
              {name}
            </button>
          ))}
        </div>
      ) : (
        <div className="grid gap-2">
          <Field label="ชื่อบริษัทนอกเครือ">
            <Input
              value={isInNetworkInsurer(value) ? "" : value}
              onChange={(e) => onChange(e.target.value)}
              placeholder="พิมพ์ชื่อบริษัท เช่น วิริยะประกันภัย"
            />
          </Field>
          {quick.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {quick.slice(0, 8).map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => onChange(name)}
                  className="h-10 rounded-lg bg-surface px-3 text-sm shadow-border"
                >
                  {name}
                </button>
              ))}
            </div>
          ) : null}
          <p className="text-xs text-muted">พิมพ์ชื่อได้เลย ไม่ต้องมีในรายการก่อน</p>
        </div>
      )}
    </div>
  );
}
