import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/label";
import { Input, NativeSelect } from "@/components/ui/input";
import { staffOptions } from "@/lib/store";

export function StaffListEditor({
  title,
  names,
  onChange,
  placeholder,
  addLabel = "เพิ่ม",
  statusOf,
  hint,
}: {
  title: string;
  names: string[];
  onChange: (names: string[]) => void;
  placeholder: string;
  addLabel?: string;
  statusOf?: (name: string) => string;
  hint?: string;
}) {
  const [draft, setDraft] = useState("");

  function add() {
    const n = draft.trim();
    if (!n) return;
    if (names.includes(n)) {
      setDraft("");
      return;
    }
    onChange([...names, n]);
    setDraft("");
  }

  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium">{title}</p>
      {hint ? <p className="text-sm text-muted">{hint}</p> : null}
      {names.length === 0 ? (
        <p className="text-sm text-muted">ยังไม่มีรายชื่อ — พิมพ์แล้วกดเพิ่ม</p>
      ) : null}
      <ul className="grid gap-2">
        {names.map((name, i) => (
          <li key={`${name}-${i}`} className="flex gap-2">
            <Input
              value={name}
              onChange={(e) => {
                const next = [...names];
                next[i] = e.target.value;
                onChange(next);
              }}
              onBlur={() => {
                const cleaned = names.map((n) => n.trim()).filter(Boolean);
                const unique = [...new Set(cleaned)];
                if (unique.join("\0") !== names.join("\0")) onChange(unique);
              }}
              aria-label={`${title} ${i + 1}`}
            />
            {statusOf?.(name) ? (
              <span className="grid h-11 shrink-0 place-items-center rounded-lg bg-surface-2 px-3 text-sm font-semibold">
                {statusOf(name)}
              </span>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`ลบ ${name}`}
              onClick={() => onChange(names.filter((_, idx) => idx !== i))}
            >
              <Trash2 className="size-4" />
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={placeholder}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" variant="secondary" onClick={add}>
          <Plus className="size-4" />
          {addLabel}
        </Button>
      </div>
    </div>
  );
}

export function StaffPicker({
  label,
  value,
  names,
  onChange,
  allowEmpty,
  onlyListed,
}: {
  label: string;
  value: string;
  names: string[];
  onChange: (value: string) => void;
  allowEmpty?: boolean;
  onlyListed?: boolean;
}) {
  const options = onlyListed ? names : staffOptions(names, value);
  if (options.length === 0) {
    return (
      <Field
        label={label}
        hint={
          <>
            พิมพ์ชื่อได้เลย หรือ{" "}
            <Link to="/settings" className="font-medium text-accent hover:underline">
              แก้รายชื่อที่ตั้งค่าอู่
            </Link>
          </>
        }
      >
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={allowEmpty ? "ยังไม่ระบุ" : "ชื่อ"}
        />
      </Field>
    );
  }
  return (
    <Field label={label}>
      <NativeSelect value={value} onChange={(e) => onChange(e.target.value)}>
        {allowEmpty ? <option value="">ยังไม่ระบุ</option> : null}
        {options.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </NativeSelect>
    </Field>
  );
}
