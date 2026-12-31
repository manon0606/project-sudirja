import type { NextRequest } from "next/server";
import { fail, ok, requireAdminOrPosKey } from "@/lib/api-helpers";
import { riwayatPos } from "@/lib/sync-riwayat";

export async function POST(request: NextRequest) {
  const akses = await requireAdminOrPosKey(request, "pesanan");
  if ("error" in akses) return akses.error;
  const body: unknown = await request.json().catch(() => null);
  const ids = body && typeof body === "object" && "localIds" in body ? body.localIds : null;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
      !ids.every((id): id is string => typeof id === "string" && !!id.trim() && id.length <= 64)) {
    return fail(422, "VALIDATION_ERROR", "Kirim 1–100 localIds pesanan POS.");
  }
  try {
    return ok({ pesanan: await riwayatPos(ids) });
  } catch (error) {
    console.error("[pos/sync/riwayat]", error);
    return fail(500, "INTERNAL_ERROR", "Gagal membaca riwayat POS.");
  }
}
