import { useEffect, useState } from "react";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { formatDate, formatDateCe, parseDayInput } from "@/lib/format";

export function DateField({
  label,
  value,
  onChange,
  required,
  className,
  bare,
}: {
  label?: string;
  value: string;
  onChange: (isoDay: string) => void;
  required?: boolean;
  className?: string;
  bare?: boolean;
}) {
  const [text, setText] = useState(() => (value ? formatDate(value) : ""));

  useEffect(() => {
    setText(value ? formatDate(value) : "");
  }, [value]);

  function commit() {
    if (!text.trim()) {
      onChange("");
      return;
    }
    const iso = parseDayInput(text);
    if (!iso) {
      setText(value ? formatDate(value) : "");
      return;
    }
    onChange(iso);
    setText(formatDate(iso));
  }

  const input = (
    <Input
      inputMode="numeric"
      placeholder="วว/ดด/ปป"
      value={text}
      required={required}
      aria-label={label}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
      }}
    />
  );
  const hint = value
    ? `${formatDate(value)} พ.ศ. · ${formatDateCe(value)} ค.ศ.`
    : "วว/ดด/ปป เช่น 12/10/69 พ.ศ. หรือ 12/10/26 ค.ศ.";
  if (bare) {
    return (
      <div className={className}>
        {input}
        <p className="mt-1 text-xs text-muted">{value ? hint : "วว/ดด/ปป"}</p>
      </div>
    );
  }
  return (
    <Field label={label ?? "วันที่"} className={className}>
      {input}
      <p className="text-xs text-muted">{hint}</p>
    </Field>
  );
}
