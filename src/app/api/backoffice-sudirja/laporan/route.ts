import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { generateLaporan, parseLaporanParams } from "@/lib/laporan-service";

/**
 * GET /laporan?tipe=daily|monthly|yearly|custom&dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD
 * Menghasilkan laporan keuangan real-time dari data transaksi.
 */
export async function GET(request: NextRequest) {
  const tolak = await tolakTanpaIzin(["laporan"]);
  if (tolak) return tolak;
  const parsed = parseLaporanParams(request.nextUrl.searchParams);
  if (!parsed.ok) return fail(422, "VALIDATION_ERROR", parsed.message);
  try {
    const report = await generateLaporan(parsed.params);
    return ok(report);
  } catch (e) {
    console.error("[laporan/generate]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}
