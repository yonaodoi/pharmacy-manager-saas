const TILL_ID_KEY = 'pharmacy-manager-till-id';
let fallbackTillId = '';
const newTillId = () => `till-${typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`}`;

export function getTillId() {
  try {
    const saved = window.localStorage.getItem(TILL_ID_KEY);
    if (saved && /^till-[A-Za-z0-9-]{8,80}$/.test(saved)) return saved;
    const created = newTillId();
    window.localStorage.setItem(TILL_ID_KEY, created);
    return created;
  } catch {
    if (!fallbackTillId) fallbackTillId = newTillId();
    return fallbackTillId;
  }
}
