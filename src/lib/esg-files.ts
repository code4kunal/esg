/**
 * Real file upload / download for ESG records.
 *
 * Upload: ask the ESG backend for a presigned POST (/uploads/presign), then the
 * browser sends the file straight to S3 — the backend never handles the bytes.
 * The returned key is attached to a record (compliance document, lifecycle
 * step, plan action); the backend checks the file really landed.
 * Download: each record has its own endpoint that returns a short-lived link,
 * so a file can only be opened through the record it belongs to.
 */
import { esgApi } from "./esg-api";

export type UploadedFile = { fileKey: string; fileName: string; size: number };

type Presign = {
  upload_url: string;
  fields: Record<string, string>;
  file_key: string;
  max_bytes: number;
};

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export async function uploadFile(file: File): Promise<UploadedFile> {
  if (file.size === 0) throw new Error("The file is empty.");
  const p = await esgApi.post<Presign>("/uploads/presign", {
    filename: file.name,
    content_type: file.type || "application/octet-stream",
  });
  if (file.size > p.max_bytes) {
    throw new Error(`The file is larger than the ${fmtBytes(p.max_bytes)} limit.`);
  }
  const form = new FormData();
  for (const [k, v] of Object.entries(p.fields)) form.append(k, v);
  form.append("file", file); // must be the last field for S3
  let res: Response;
  try {
    res = await fetch(p.upload_url, { method: "POST", body: form });
  } catch {
    throw new Error("Could not reach file storage. Check your connection and try again.");
  }
  if (!res.ok) throw new Error(`File storage refused the upload (${res.status}).`);
  return { fileKey: p.file_key, fileName: file.name, size: file.size };
}

/** Open a record's file in a new tab via its download endpoint. */
export async function openFile(downloadPath: string): Promise<void> {
  // Open the tab synchronously (inside the click) so pop-up blockers allow it.
  const tab = window.open("about:blank", "_blank");
  try {
    const r = await esgApi.get<{ downloadUrl: string }>(downloadPath);
    if (tab) tab.location.href = r.downloadUrl;
    else window.location.href = r.downloadUrl;
  } catch (e) {
    tab?.close();
    throw e;
  }
}
