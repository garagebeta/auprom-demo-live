import { LABOR_DEPTS, type LaborDept, type LaborLine } from "./types";

export function emptyLaborLines(): LaborLine[] {
  return LABOR_DEPTS.map((dept) => ({ dept, amount: 0, days: 0, names: [] }));
}

export function normalizeLaborLines(raw: unknown): LaborLine[] {
  const list = Array.isArray(raw) ? raw : [];
  return LABOR_DEPTS.map((dept) => {
    const found = list.find((item) => item && typeof item === "object" && (item as LaborLine).dept === dept);
    const row = found && typeof found === "object" ? (found as Partial<LaborLine>) : {};
    const names = Array.isArray(row.names)
      ? row.names.filter((name): name is string => typeof name === "string")
      : [];
    return {
      dept,
      amount: Number(row.amount) || 0,
      days: Number(row.days) || 0,
      names,
    };
  });
}

export function withLegacyCrew(lines: LaborLine[], mechanic: string): LaborLine[] {
  if (lines.some((line) => line.names.length > 0)) return lines;
  const names = mechanic
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (!names.length) return lines;
  return lines.map((line) => (line.dept === "knock" ? { ...line, names } : line));
}

export function crewSummary(lines: LaborLine[] | undefined): string {
  const names = (lines ?? []).flatMap((line) => line.names.map((name) => name.trim()).filter(Boolean));
  return [...new Set(names)].join(", ");
}

export function crewDetail(lines: LaborLine[] | undefined): string {
  return normalizeLaborLines(lines)
    .map((line) => {
      const names = line.names.map((name) => name.trim()).filter(Boolean);
      if (!names.length) return "";
      return `${laborDeptLabel(line.dept)} ${names.join(", ")}`;
    })
    .filter(Boolean)
    .join(" · ");
}

export function laborTotal(lines: LaborLine[] | undefined): number {
  return (lines ?? []).reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
}

export function laborDeptLabel(dept: LaborDept): string {
  if (dept === "knock") return "ช่างเคาะ";
  if (dept === "putty") return "ช่างโป๊ว";
  if (dept === "paint") return "ช่างสี";
  if (dept === "polish") return "ช่างขัด";
  return "ช่างรับเหมา";
}
