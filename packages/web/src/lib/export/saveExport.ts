import { toJstDateString } from '@majsoul-tracker/shared';
import type { ExportSaveResponse } from '@majsoul-tracker/shared';

export async function saveExportToServer(
  blob: Blob,
  filename: string,
  exportedAt: Date,
  contentType: 'image/png' | 'text/html; charset=utf-8',
): Promise<ExportSaveResponse> {
  const dateDir = toJstDateString(exportedAt.getTime());
  const params = new URLSearchParams({
    filename,
    date: dateDir,
  });

  const res = await fetch(`/api/exports?${params.toString()}`, {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: blob,
  });

  if (!res.ok) {
    let errorMsg = `HTTP ${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) errorMsg = body.error;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(errorMsg);
  }

  return (await res.json()) as ExportSaveResponse;
}
