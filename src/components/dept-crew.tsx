import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LABOR_DEPT_LABEL } from "@/lib/constants";
import { crewSummary, normalizeLaborLines, withLegacyCrew } from "@/lib/labor";
import type { Job, LaborDept, LaborLine } from "@/lib/types";
import { LABOR_DEPTS } from "@/lib/types";

export function DeptCrewEditor({
  lines,
  mechanics,
  contractors = [],
  onChange,
}: {
  lines: LaborLine[];
  mechanics: string[];
  contractors?: string[];
  onChange: (lines: LaborLine[]) => void;
}) {
  const rows = normalizeLaborLines(lines);

  function setDept(dept: LaborDept, names: string[]) {
    onChange(rows.map((line) => (line.dept === dept ? { ...line, names } : line)));
  }

  return (
    <div className="grid gap-3">
      <div>
        <p className="text-sm font-medium">ช่างผู้รับผิดชอบ</p>
        <p className="mt-1 text-sm text-muted">ใส่ได้หลายคน แยกตามแผนก พิมพ์ชื่อเอง เพิ่มหรือลบได้</p>
      </div>
      <div className="auto-grid grid gap-3">
        {LABOR_DEPTS.map((dept) => {
          const line = rows.find((row) => row.dept === dept) ?? { dept, amount: 0, days: 0, names: [] };
          const suggestions = dept === "contract" ? contractors : mechanics;
          return (
            <div key={dept} className="grid gap-2 rounded-xl bg-surface-2 p-3">
              <p className="text-sm font-medium">{LABOR_DEPT_LABEL[dept]}</p>
              {line.names.length === 0 ? (
                <p className="text-xs text-subtle">ยังไม่มีช่างแผนกนี้</p>
              ) : (
                <ul className="grid gap-2">
                  {line.names.map((name, index) => (
                    <li key={`${dept}-${index}`} className="flex gap-2">
                      <Input
                        list={`crew-${dept}`}
                        value={name}
                        onChange={(e) =>
                          setDept(
                            dept,
                            line.names.map((current, i) => (i === index ? e.target.value : current)),
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.preventDefault();
                        }}
                        placeholder={dept === "contract" ? "พิมพ์ชื่อช่างรับเหมา" : "พิมพ์ชื่อช่าง"}
                        aria-label={`${LABOR_DEPT_LABEL[dept]} คนที่ ${index + 1}`}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0 text-danger"
                        aria-label={`ลบช่าง${LABOR_DEPT_LABEL[dept]} คนที่ ${index + 1}`}
                        onClick={() => setDept(dept, line.names.filter((_, i) => i !== index))}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <datalist id={`crew-${dept}`}>
                {suggestions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="justify-self-start"
                onClick={() => setDept(dept, [...line.names, ""])}
              >
                <Plus className="size-4" />
                เพิ่มช่าง
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DeptCrew({
  job,
  mechanics,
  contractors = [],
  onChange,
}: {
  job: Job;
  mechanics: string[];
  contractors?: string[];
  onChange: (patch: Pick<Job, "laborLines" | "mechanic">) => void;
}) {
  const lines = withLegacyCrew(normalizeLaborLines(job.laborLines), job.mechanic);
  return (
    <DeptCrewEditor
      lines={lines}
      mechanics={mechanics}
      contractors={contractors}
      onChange={(next) => onChange({ laborLines: next, mechanic: crewSummary(next) })}
    />
  );
}
