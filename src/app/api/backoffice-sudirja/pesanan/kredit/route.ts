import type { NextRequest } from "next/server";
import { ok, fail, tolakTanpaIzinAtauPosKey } from "@/lib/api-helpers";
import { listKredit, parseKreditListParams } from "@/lib/pesanan-service";

/** GET /pesanan/kredit — list pesanan kredit + agregat pembayaran angsuran. */
export async function GET(request: NextRequest) {
  const tolak = await tolakTanpaIzinAtauPosKey(request, ["pesanan"]);
  if (tolak) return tolak;
  try {
    const opts = parseKreditListParams(request.nextUrl.searchParams);
    const result = await listKredit(opts);
    return ok(result);
  } catch (error) {
    console.error("[pesanan/kredit] error:", error);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server. Coba lagi nanti.");
  }
}
