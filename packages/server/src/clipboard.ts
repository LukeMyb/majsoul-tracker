import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function isPngBuffer(buf: Buffer): boolean {
  return buf.length >= PNG_MAGIC.length && buf.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC);
}

export async function copyPngToSystemClipboard(pngBuffer: Buffer): Promise<void> {
  if (!isPngBuffer(pngBuffer)) {
    throw new Error('有効な PNG データではありません');
  }

  if (process.platform !== 'win32') {
    throw new Error(`このOS (${process.platform}) ではサーバー経由のクリップボードコピーに対応していません`);
  }

  const tmpPath = path.join(os.tmpdir(), `majsoul-clipboard-${randomUUID()}.png`);
  await writeFile(tmpPath, pngBuffer);

  const psScript = [
    'Add-Type -AssemblyName System.Windows.Forms, System.Drawing',
    '$path = $env:MAJSOUL_CLIPBOARD_PNG',
    '$img = [System.Drawing.Image]::FromFile($path)',
    'try { [System.Windows.Forms.Clipboard]::SetImage($img) } finally { $img.Dispose() }',
  ].join('; ');

  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Sta', '-Command', psScript],
      {
        env: {
          ...process.env,
          MAJSOUL_CLIPBOARD_PNG: tmpPath,
        },
        timeout: 15_000,
        windowsHide: true,
      },
    );
  } finally {
    await unlink(tmpPath).catch(() => {
      // ignore temp cleanup errors
    });
  }
}
