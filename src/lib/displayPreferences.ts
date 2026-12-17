export type DisplayDateFormat = 'dd MMM yyyy' | 'dd/MM/yyyy' | 'MM/dd/yyyy' | 'yyyy-MM-dd';

export interface DisplayPreferences {
  dateFormat: DisplayDateFormat;
  useAbbreviations: boolean;
}

const DEFAULT_PREFERENCES: DisplayPreferences = {
  dateFormat: 'dd MMM yyyy',
  useAbbreviations: true,
};

const DATE_FORMATS: DisplayDateFormat[] = ['dd MMM yyyy', 'dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd'];
let preferences = { ...DEFAULT_PREFERENCES };

export function setDisplayPreferences(dateFormat?: string | null, useAbbreviations?: boolean | null): void {
  preferences = {
    dateFormat: DATE_FORMATS.includes(dateFormat as DisplayDateFormat) ? dateFormat as DisplayDateFormat : DEFAULT_PREFERENCES.dateFormat,
    useAbbreviations: useAbbreviations !== false,
  };
}

export function getDisplayPreferences(): DisplayPreferences {
  return { ...preferences };
}

export function displayLabel(full: string, abbreviated: string): string {
  return preferences.useAbbreviations ? abbreviated : full;
}

export function formatDisplayDate(date: Date, dateFormat = preferences.dateFormat): string {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = String(date.getFullYear()).padStart(4, '0');
  if (dateFormat === 'dd/MM/yyyy') return `${day}/${month}/${year}`;
  if (dateFormat === 'MM/dd/yyyy') return `${month}/${day}/${year}`;
  if (dateFormat === 'yyyy-MM-dd') return `${year}-${month}-${day}`;
  const monthName = date.toLocaleDateString('en-GB', { month: 'short' });
  return `${day} ${monthName} ${year}`;
}
