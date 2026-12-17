/* Opens a report from anywhere (Dashboard tiles, report rows, notifications): the app goes to
 * Reports, picks the report and, when given, the filter (customer, supplier…) and period. */
export const OPEN_REPORT_EVENT = 'pharmacy-open-report';
export type ReportLink = { report: string; filter?: string; from?: string; to?: string };

export function openReport(link: ReportLink) {
  try {
    sessionStorage.setItem('pm-report', link.report);
    if (link.filter) sessionStorage.setItem('pm-report-filter', link.filter); else sessionStorage.removeItem('pm-report-filter');
    if (link.from && link.to) sessionStorage.setItem('pm-report-range', JSON.stringify({ from: link.from, to: link.to })); else sessionStorage.removeItem('pm-report-range');
  } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent(OPEN_REPORT_EVENT, { detail: link }));
}

/* Reads (and clears) what openReport asked for. */
export function takeReportRequest(): { report: string; filter: string; range: { from: string; to: string } | null } {
  let report = ''; let filter = ''; let range: { from: string; to: string } | null = null;
  try {
    report = sessionStorage.getItem('pm-report') || ''; filter = sessionStorage.getItem('pm-report-filter') || '';
    const r = sessionStorage.getItem('pm-report-range'); if (r) range = JSON.parse(r);
    sessionStorage.removeItem('pm-report'); sessionStorage.removeItem('pm-report-filter'); sessionStorage.removeItem('pm-report-range');
  } catch { /* ignore */ }
  return { report, filter, range };
}
