/** Offset WIB tetap (UTC+7). */
export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Instan UTC dari wall-clock WIB (mis. 28 Sep 00:00 WIB → 27 Sep 17:00 UTC). */
export function wibInstant(y: number, m: number, d: number, h = 0, mi = 0, s = 0, ms = 0): Date {
  return new Date(Date.UTC(y, m, d, h, mi, s, ms) - WIB_OFFSET_MS);
}

/** Format Date → "YYYY-MM-DD HH:mm:ss" dalam UTC, sesuai penyimpanan kolom datetime DB. */
export function fmtDt(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** Batas UTC untuk filter tanggal kalender WIB, termasuk pergantian bulan dan tahun. */
export function batasHariWib(tanggal: string, berikut = false): string {
  const [tahun, bulan, hari] = tanggal.split("-").map(Number);
  return fmtDt(wibInstant(tahun, bulan - 1, hari + Number(berikut)));
}
