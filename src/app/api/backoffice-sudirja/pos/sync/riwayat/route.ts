import type { NextRequest } from "next/server";
import { fail, ok, requireAdminOrPosKey } from "@/lib/api-helpers";
import { riwayatPos, versiRiwayat } from "@/lib/sync-riwayat";

export async function POST(request: NextRequest) {
  const akses = await requireAdminOrPosKey(request, "pesanan");
  if ("error" in akses) return akses.error;
  const body: unknown = await request.json().catch(() => null);
  const ids = body && typeof body === "object" && "localIds" in body ? body.localIds : null;
  const ringkas = body && typeof body === "object" && "mode" in body && body.mode === "versi";
  const batas = ringkas ? 2000 : 100;
  if (!Array.isArray(ids) || !ids.length || ids.length > batas ||
      !ids.every((id): id is string => typeof id === "string" && !!id.trim() && id.length <= 64)) {
    return fail(422, "VALIDATION_ERROR", `Kirim 1–${batas} localIds pesanan POS.`);
  }
  try {
    if (ringkas) return ok({ versi: await versiRiwayat(ids) });
    return ok({ pesanan: await riwayatPos(ids) });
  } catch (error) {
    console.error("[pos/sync/riwayat]", error);
    return fail(500, "INTERNAL_ERROR", "Gagal membaca riwayat POS.");
  }
}
