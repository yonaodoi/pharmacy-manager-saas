export const PHARMACY_ID_PATTERN = /^[A-Z]{3}-[0-9]{4,}$/;
export const PHARMACY_ID_INPUT_PATTERN = '(?:[A-Za-z]{3}-[0-9]{4,}|PH-[0-9A-Fa-f]{16})';
export const PHARMACY_ID_PLACEHOLDER = 'EPL-0001';

export function pharmacyPrefixFromName(name: string): string {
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
