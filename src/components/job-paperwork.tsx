/** เอกสารทั้งใบงานอยู่ก้อนเดียว: ใบรับรถ ใบเสนอราคา ใบแจ้งหนี้ ไฟล์แนบ และเอกสารภาษี */
import { JobAcctPanel } from "@/components/acct/job-acct-panel";
import { JobDocGroup } from "@/components/job-doc-group";
import { JobDocs } from "@/components/job-docs";
import type { Job, JobDocument } from "@/lib/types";

export function JobPaperwork({
  job,
  onDocs,
  onNote,
}: {
  job: Job;
  onDocs: (docs: JobDocument[], driveFolderId?: string) => void;
  onNote: (docsNote: string) => void;
}) {
  return (
    <section className="grid gap-3" data-testid="job-paperwork">
      <header className="grid gap-1">
        <h2 className="font-display text-xl font-semibold">เอกสารของใบงานนี้</h2>
        <p className="text-sm text-muted">
          ใบรับรถ ใบเสนอราคา ใบแจ้งหนี้ ไฟล์แนบ และเอกสารภาษีอยู่ด้วยกัน จากแถวเดียวกันแชร์ พิมพ์ เพิ่ม ลบ และแก้ไขหัวเอกสารได้โดยไม่เปิดหน้าพิมพ์
        </p>
      </header>
      <JobDocGroup job={job} />
      <JobDocs job={job} onChange={onDocs} onNote={onNote} />
      <JobAcctPanel job={job} />
    </section>
  );
}
