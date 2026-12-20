export const URS_PRIORITIES = [
  { value: 'normal', label: 'Normal', timeline: 'Reply within 2 weeks' },
  { value: 'high', label: 'High', timeline: 'Reply within 7 days' },
  { value: 'urgent', label: 'Urgent', timeline: 'Reply within 2 days' },
] as const;

export const URS_PRIORITY_DAYS: Record<string, number> = { normal: 14, high: 7, urgent: 2 };

/** Suggested needed-by date (YYYY-MM-DD, local time) for a priority level. */
export function ursNeededByDate(priority: string, from: Date = new Date()): string {
  const date = new Date(from);
  date.setDate(date.getDate() + (URS_PRIORITY_DAYS[priority] ?? URS_PRIORITY_DAYS.normal));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
