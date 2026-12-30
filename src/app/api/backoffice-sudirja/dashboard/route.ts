import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { getDashboard, parseDashboardParams } from "@/lib/dashboard-service";

/** GET /dashboard?range=7|30|year — ringkasan aktivitas toko (data real). */
export async function GET(request: NextRequest) {
  const tolak = await tolakTanpaIzin(["dashboard"]);
  if (tolak) return tolak;
  const parsed = parseDashboardParams(request.nextUrl.searchParams);
  if (!parsed.ok) return fail(422, "VALIDATION_ERROR", parsed.message);
  try {
    return ok(await getDashboard({ range: parsed.range }));
  } catch (e) {
    console.error("[dashboard]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}
