import type { Job } from "@/lib/types";
import { createId } from "@/lib/utils";

export function skipInvoice(job: Job, value: string): Partial<Job> {
  if (value.startsWith("extra:")) {
    const id = value.slice("extra:".length);
    const invoiceDocs = { ...(job.invoiceDocs ?? {}) };
    delete invoiceDocs[value];
    return {
      extraInvoices: (job.extraInvoices ?? []).filter((row) => row.id !== id),
      invoiceDocs,
      invoiceSkip: (job.invoiceSkip ?? []).filter((row) => row !== value),
    };
  }
  return { invoiceSkip: [...new Set([...(job.invoiceSkip ?? []), value])] };
}

export function restoreInvoice(job: Job, value: string): Partial<Job> {
  return { invoiceSkip: (job.invoiceSkip ?? []).filter((row) => row !== value) };
}

export function hideQuote(job: Job): Partial<Job> {
  return { quoteHidden: true };
}

export function showQuote(job: Job): Partial<Job> {
  return { quoteHidden: false };
}

export function addExtraQuote(job: Job): Partial<Job> {
  const n = (job.extraQuotes?.length ?? 0) + 1;
  return { extraQuotes: [...(job.extraQuotes ?? []), { id: createId(), title: n === 1 ? "ใบเสนอราคาเพิ่ม" : `ใบเสนอราคาเพิ่ม ${n}` }] };
}

export function renameExtraQuote(job: Job, id: string, title: string): Partial<Job> {
  const next = title.trim();
  if (!next) return {};
  return { extraQuotes: (job.extraQuotes ?? []).map((row) => (row.id === id ? { ...row, title: next } : row)) };
}

export function renameExtraInvoice(job: Job, id: string, title: string): Partial<Job> {
  const next = title.trim();
  if (!next) return {};
  return { extraInvoices: (job.extraInvoices ?? []).map((row) => (row.id === id ? { ...row, title: next } : row)) };
}

export function removeExtraQuote(job: Job, id: string): Partial<Job> {
  const quotes = { ...(job.quotes ?? {}) };
  delete quotes[id];
  return { extraQuotes: (job.extraQuotes ?? []).filter((row) => row.id !== id), quotes };
}

export function addExtraInvoice(job: Job): Partial<Job> {
  const n = (job.extraInvoices?.length ?? 0) + 1;
  return { extraInvoices: [...(job.extraInvoices ?? []), { id: createId(), title: n === 1 ? "ใบแจ้งหนี้เพิ่ม" : `ใบแจ้งหนี้เพิ่ม ${n}` }] };
}
