export function readLocalJson<T>(key: string): T | null {
  try {
    const value = globalThis.localStorage.getItem(key);
    return value ? JSON.parse(value) as T : null;
  } catch {
    return null;
  }
}

export function writeLocalJson(key: string, value: unknown): boolean {
  try {
    globalThis.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function writeLocalJsonRequired(key: string, value: unknown, message: string): void {
  if (!writeLocalJson(key, value)) throw new Error(message);
}
