import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { todayJst } from '@majsoul-tracker/shared';
import type { ExportSaveResponse } from '@majsoul-tracker/shared';
import type { AppConfig } from '@majsoul-tracker/collector';

export type ExportFormat = 'png' | 'html';

const DATE_DIR_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const INVALID_FILENAME_CHARS_REGEX = /[<>:"/\\|?*]/;
const WINDOWS_RESERVED_NAME_REGEX = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_STEM_LENGTH = 180;
const MAX_DUPLICATE_ATTEMPTS = 999;

export function resolveDownloadsDir(config: AppConfig, overrideDir?: string): string {
  if (overrideDir) {
    return path.resolve(overrideDir);
  }
  if (config.dbPath !== ':memory:') {
    return path.join(path.dirname(config.dbPath), 'downloads');
  }
  return path.join(path.resolve(config.workspaceRoot), 'data', 'downloads');
}

export function isValidDateDir(value: string): boolean {
  const match = DATE_DIR_REGEX.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() + 1 === month &&
    d.getUTCDate() === day
  );
}

function hasControlChars(input: string): boolean {
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function validateExportFilename(
  rawFilename: string,
  expectedFormat: ExportFormat,
): string | null {
  const trimmed = rawFilename.trim();
  if (!trimmed || hasControlChars(trimmed)) {
    return null;
  }
  if (trimmed.includes('..') || INVALID_FILENAME_CHARS_REGEX.test(trimmed)) {
    return null;
  }
  if (path.basename(trimmed) !== trimmed) {
    return null;
  }

  const extSuffix = `.${expectedFormat}`;
  if (!trimmed.toLowerCase().endsWith(extSuffix)) {
    return null;
  }

  const rawStem = trimmed.slice(0, -extSuffix.length).replace(/[. ]+$/g, '');
  if (!rawStem || WINDOWS_RESERVED_NAME_REGEX.test(rawStem)) {
    return null;
  }

  const safeStem = rawStem.slice(0, MAX_STEM_LENGTH);
  return `${safeStem}${extSuffix}`;
}

export interface SaveExportFileParams {
  readonly downloadsDir: string;
  readonly workspaceRoot: string;
  readonly filename: string;
  readonly format: ExportFormat;
  readonly data: Buffer;
  readonly dateDir?: string;
}

function isEexistError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'EEXIST'
  );
}

export async function saveExportFile(params: SaveExportFileParams): Promise<ExportSaveResponse> {
  const { downloadsDir, workspaceRoot, filename, format, data } = params;
  const dateDir = params.dateDir ?? todayJst();

  if (!isValidDateDir(dateDir)) {
    throw new Error(`不正な日付ディレクトリです: "${dateDir}" (YYYY-MM-DD 形式で指定してください)`);
  }

  const safeFilename = validateExportFilename(filename, format);
  if (!safeFilename) {
    throw new Error(`不正なファイル名です: "${filename}"`);
  }

  const rootDir = path.resolve(downloadsDir);
  const targetDir = path.resolve(rootDir, dateDir);
  if (!targetDir.startsWith(`${rootDir}${path.sep}`)) {
    throw new Error('保存先パスが許可されたディレクトリ外を指しています');
  }

  await mkdir(targetDir, { recursive: true });

  const extSuffix = `.${format}`;
  const stem = safeFilename.slice(0, -extSuffix.length);

  let finalFilename: string | null = null;
  let savedPath: string | null = null;

  for (let attempt = 1; attempt <= MAX_DUPLICATE_ATTEMPTS; attempt += 1) {
    const candidateName = attempt === 1 ? safeFilename : `${stem}_${attempt}${extSuffix}`;
    const candidatePath = path.resolve(targetDir, candidateName);
    if (!candidatePath.startsWith(`${targetDir}${path.sep}`)) {
      throw new Error('保存先パスが許可されたディレクトリ外を指しています');
    }

    try {
      await writeFile(candidatePath, data, { flag: 'wx' });
      finalFilename = candidateName;
      savedPath = candidatePath;
      break;
    } catch (err: unknown) {
      if (isEexistError(err)) {
        continue;
      }
      throw err;
    }
  }

  if (!finalFilename || !savedPath) {
    throw new Error('同名ファイルが多すぎるため保存できませんでした');
  }

  const absWorkspace = path.resolve(workspaceRoot);
  const relFromWorkspace = path.relative(absWorkspace, savedPath);
  const relativePath =
    relFromWorkspace &&
    !relFromWorkspace.startsWith('..') &&
    !path.isAbsolute(relFromWorkspace)
      ? relFromWorkspace.replaceAll('\\', '/')
      : path.posix.join('downloads', dateDir, finalFilename);

  return {
    filename: finalFilename,
    dateDir,
    relativePath,
    savedPath,
    sizeBytes: data.byteLength,
  };
}
