export const PHARMACY_ID_PATTERN = /^[A-Z]{3}-[0-9]{4,}$/;
export const LEGACY_PHARMACY_ID_PATTERN = /^PH-[0-9A-F]{16}$/;
export const PHARMACY_PREFIX_PATTERN = /^[A-Z]{3}$/;
export const PHARMACY_ID_NUMBER_LOCK = 'pharmacy_tenant_number_lock';
const PHARMACY_ID_NUMBER_PATTERN = /^[A-Z]{3}-([0-9]{4,})$/;

export function normalizePharmacyId(value) {
  return String(value || '').trim().toUpperCase();
}

export function pharmacyNumberFromId(value) {
  const match = PHARMACY_ID_NUMBER_PATTERN.exec(normalizePharmacyId(value));
  if (!match) return 0;
  const number = Number(match[1]);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

export function normalizePharmacyPrefix(value) {
  const prefix = String(value || '').trim().toUpperCase();
  return PHARMACY_PREFIX_PATTERN.test(prefix) ? prefix : '';
}

export function isValidPharmacyId(value) {
  const id = normalizePharmacyId(value);
  return PHARMACY_ID_PATTERN.test(id) || LEGACY_PHARMACY_ID_PATTERN.test(id);
}

export function pharmacyPrefixFromName(name) {
  const cleaned = String(name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/Ø/g, 'O')
    .replace(/ø/g, 'o')
    .replace(/['’]/g, '')
    .toUpperCase();
  const words = (cleaned.match(/[A-Z0-9]+/g) || [])
    .map((word) => word.replace(/[^A-Z]/g, ''))
    .filter(Boolean);
  if (!words.length) return 'PHM';

  const initials = words.map((word) => word[0]).join('');
  let prefix = initials.slice(0, 3);
  if (prefix.length < 3) {
    for (const word of words) {
      for (let index = 1; index < word.length && prefix.length < 3; index += 1) {
        prefix += word[index];
      }
      if (prefix.length >= 3) break;
    }
  }
  return prefix.padEnd(3, 'X').slice(0, 3);
}

export function formatPharmacyId(prefix, number) {
  const normalizedPrefix = normalizePharmacyPrefix(prefix);
  if (!normalizedPrefix) throw new Error('A pharmacy ID prefix must be three letters.');
  const sequence = Number(number);
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('A pharmacy ID number must be a positive whole number.');
  return `${normalizedPrefix}-${String(sequence).padStart(4, '0')}`;
}
