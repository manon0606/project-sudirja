export const PROFILE_KEY = "sudirja-user";
export const REPORT_KEY = "sudirja_laporan_history";

export function clearReportHistory() {
  // Bersihkan juga cache bersama versi lama pada komputer kasir.
  try { localStorage.removeItem(REPORT_KEY); } catch { /* Storage diblokir. */ }
  try { sessionStorage.removeItem(REPORT_KEY); } catch { /* Storage diblokir. */ }
}

export function clearBrowserSession() {
  clearReportHistory();
  try { localStorage.removeItem(PROFILE_KEY); } catch { /* Cookie tetap dicabut di server. */ }
}
