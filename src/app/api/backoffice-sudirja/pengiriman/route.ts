import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { listPengiriman, parsePengirimanListParams } from "@/lib/pengiriman-service";

/** GET /pengiriman — daftar pengiriman pesanan commerce (1 pesanan = 1 pengiriman). */
export async function GET(request: NextRequest) {
  const tolak = await tolakTanpaIzin(["pengiriman"]);
  if (tolak) return tolak;
  try {
    return ok(await listPengiriman(parsePengirimanListParams(request.nextUrl.searchParams)));
  } catch (error) {
    console.error("[pengiriman/list]", error);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server. Coba lagi nanti.");
  }
}
