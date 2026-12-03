import { nextQcFromAction } from "@/lib/qc";
import { useGarage } from "@/lib/store";

const recent = new Set<string>();

export function startPendingQc(jobId: string) {
  if (recent.has(jobId)) return;
  const job = useGarage.getState().jobs.find((item) => item.id === jobId);
  if (!job || job.status !== "qc" || job.qcStatus !== "pending") return;
  recent.add(jobId);
  window.setTimeout(() => recent.delete(jobId), 1500);
  const next = nextQcFromAction("start", "", job.qcBy || "");
  useGarage.getState().updateJob(jobId, {
    qcStatus: next.qcStatus,
    qcBy: next.qcBy,
    qcAt: next.qcAt,
  });
}
