import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';

const STORAGE_PREFIX = 'majsoul-tracker:';

export type StorageParser<T> = (raw: unknown) => T | undefined;

function getLocalStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readStorage<T>(key: string, parse: StorageParser<T>): T | undefined {
  const storage = getLocalStorage();
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(`${STORAGE_PREFIX}${key}`);
    if (raw === null) return undefined;
    const parsedJson: unknown = JSON.parse(raw);
    return parse(parsedJson);
  } catch {
    return undefined;
  }
}

export function writeStorage<T>(key: string, value: T): void {
  const storage = getLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // プライベートブラウズや容量超過時は保存をスキップする
  }
}

export function parseBoolean(raw: unknown): boolean | undefined {
  return typeof raw === 'boolean' ? raw : undefined;
}

export function parsePositiveInt(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 ? raw : undefined;
}

export function parseDateString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  if (raw === '' || /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }
  return undefined;
}

export function createEnumParser<const T extends readonly string[]>(
  allowed: T,
): StorageParser<T[number]> {
  return (raw: unknown): T[number] | undefined => {
    if (typeof raw === 'string' && (allowed as readonly string[]).includes(raw)) {
      return raw as T[number];
    }
    return undefined;
  };
}

/**
 * localStorage に永続化される React state フック。
 * 初回マウント時は保存済み値があれば復元し、ユーザーが値を変更したタイミングでのみ書き込む。
 */
export function usePersistedState<T>(
  key: string,
  defaultValue: T | (() => T),
  parse: StorageParser<T>,
): [T, Dispatch<SetStateAction<T>>] {
  const dirtyRef = useRef(false);
  const [value, setValue] = useState<T>(() => {
    const stored = readStorage(key, parse);
    if (stored !== undefined) return stored;
    return typeof defaultValue === 'function' ? (defaultValue as () => T)() : defaultValue;
  });

  const setPersistedValue = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    dirtyRef.current = true;
    setValue(next);
  }, []);

  useEffect(() => {
    if (!dirtyRef.current) return;
    writeStorage(key, value);
  }, [key, value]);

  return [value, setPersistedValue];
}
