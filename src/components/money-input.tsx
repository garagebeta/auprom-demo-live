import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";

export function roundMoney(value: number): number {
  const n = Math.round((Number(value) || 0) * 100) / 100;
  return Number.isFinite(n) ? n : 0;
}

function cleanMoneyText(raw: string): string {
  const cleaned = raw.replace(/[^\d.]/g, "");
  const dot = cleaned.indexOf(".");
  if (dot < 0) return cleaned;
  const whole = cleaned.slice(0, dot);
  const frac = cleaned.slice(dot + 1).replace(/\./g, "").slice(0, 2);
  return `${whole}.${frac}`;
}

function showMoney(value: number): string {
  if (!value) return "";
  const n = roundMoney(value);
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

export function MoneyInput({
  value,
  onChange,
  className,
  placeholder = "0",
  "aria-label": ariaLabel,
}: {
  value: number;
  onChange: (n: number) => void;
  className?: string;
  placeholder?: string;
  "aria-label"?: string;
}) {
  const [text, setText] = useState(() => showMoney(value));
  const focused = useRef(false);

  useEffect(() => {
    if (focused.current) return;
    setText(showMoney(value));
  }, [value]);

  return (
    <Input
      inputMode="decimal"
      className={className}
      value={text}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={() => {
        focused.current = false;
        const n = text === "" || text === "." ? 0 : roundMoney(Number(text));
        setText(showMoney(n));
        onChange(n);
      }}
      onChange={(e) => {
        const cleaned = cleanMoneyText(e.target.value);
        setText(cleaned);
        if (cleaned === "" || cleaned === "." || cleaned.endsWith(".")) {
          if (cleaned === "") onChange(0);
          return;
        }
        const n = Number(cleaned);
        if (Number.isFinite(n)) onChange(roundMoney(n));
      }}
    />
  );
}
