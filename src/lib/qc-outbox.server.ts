export type QcOutboxItem = {
  ownerKey: string;
  jobId: string;
  jobNumber: string;
  plate: string;
  qcBy: string;
  event: "qc_enter";
  enteredAt: string;
};

// จุดต่อรอบถัดไปสำหรับกระดิ่งภายนอก / LINE OA ยังไม่ส่ง
// กุญแจกันซ้ำในอนาคต: {ownerKey}:{jobId}:{event}:{รอบเข้า QC}
const qcOutbox = new Map<string, QcOutboxItem>();

export function enqueueQcOutbox(item: QcOutboxItem): void {
  const round = item.enteredAt || "open";
  const key = `${item.ownerKey}:${item.jobId}:${item.event}:${round}`;
  qcOutbox.set(key, item);
}

export function cancelQcOutbox(ownerKey: string, jobId: string): void {
  const prefix = `${ownerKey}:${jobId}:`;
  for (const key of qcOutbox.keys()) {
    if (key.startsWith(prefix)) qcOutbox.delete(key);
  }
}
