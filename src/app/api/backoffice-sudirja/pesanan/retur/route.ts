import type { NextRequest } from "next/server";
import { ok, fail, tolakTanpaIzinAtauPosKey } from "@/lib/api-helpers";
import { listRetur, parseReturListParams } from "@/lib/pesanan-service";

/** GET /pesanan/retur — list pengembalian (retur) pesanan. */
export async function GET(request: NextRequest) {
  const tolak = await tolakTanpaIzinAtauPosKey(request, ["pesanan"]);
  if (tolak) return tolak;
  try {
    const opts = parseReturListParams(request.nextUrl.searchParams);
    const result = await listRetur(opts);
    return ok(result);
  } catch (error) {
    console.error("[pesanan/retur/list] error:", error);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server. Coba lagi nanti.");
  }
}
