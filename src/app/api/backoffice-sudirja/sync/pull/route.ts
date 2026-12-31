import type { NextRequest } from "next/server";
import { ok, fail, requireAdminOrPosKey } from "@/lib/api-helpers";
import { indeksSinkron, pullDelta } from "@/lib/sync-service";

/**
 * GET /sync/pull?since=<ISO-8601>&limit=<n> — delta sinkronisasi POS.
 *
 * Mengembalikan baris `produk`, `produkSatuan`, `stok`, dan `promo` dengan
 * `updated_at >= since`. Tanpa `since` = tarik seluruh data (bootstrap).
 *
 * Lanjutkan dengan ?cursor=<data.nextCursor> selama masih ada halaman.
 * Simpan data.next sebagai since hanya setelah halaman terakhir tersimpan.
 */
export async function GET(request: NextRequest) {
  const requester = await requireAdminOrPosKey(request);
  if ("error" in requester) return requester.error;

  const q = request.nextUrl.searchParams;
  const since = q.get("since")?.trim() || null;
  const limitRaw = Number(q.get("limit") ?? "");
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined;

  try {
    if (q.get("indeks") === "1") {
      const setelah = Number(q.get("setelah") ?? "0");
      if (!Number.isSafeInteger(setelah) || setelah < 0 || since || q.has("cursor")) {
        return fail(422, "VALIDATION_ERROR", "Parameter indeks sinkronisasi tidak valid.");
      }
      return ok({ indeks: await indeksSinkron(setelah, limit) });
    }
    return ok(await pullDelta(since, limit, q.get("cursor") ?? undefined));
  } catch (error) {
    const pesan = error instanceof Error ? error.message : "Terjadi kesalahan server.";
    if (pesan.includes("`since`") || pesan.includes("`cursor`")) return fail(422, "VALIDATION_ERROR", pesan);
    console.error("[sync/pull] error:", error);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server. Coba lagi nanti.");
  }
}
