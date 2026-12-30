import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { createPengeluaran, listPengeluaran, validatePengeluaran } from "@/lib/pengeluaran-service";

/** GET — list lengkap pengeluaran (urut tanggal desc, tanpa pagination). */
export async function GET() {
  const tolak = await tolakTanpaIzin(["pengeluaran"]);
  if (tolak) return tolak;
  const admin = await requireAdmin();
  if (!admin) return fail(401, "UNAUTHORIZED", "Sesi tidak valid atau sudah berakhir.");
  try {
    return ok(await listPengeluaran());
  } catch (e) {
    console.error("[pengeluaran/list]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

/** POST — create pengeluaran (nomor server-generated EXP-YYYYMMDD-XXXXXXXX). */
export async function POST(request: NextRequest) {
  const tolak = await tolakTanpaIzin(["pengeluaran"]);
  if (tolak) return tolak;
  const admin = await requireAdmin();
  if (!admin) return fail(401, "UNAUTHORIZED", "Sesi tidak valid atau sudah berakhir.");
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const parsed = validatePengeluaran(body);
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", parsed.message ?? "Data pengeluaran tidak valid.", parsed.details);
  }
  try {
    return ok(
      await createPengeluaran(parsed.data, {
        nama: admin.admin.full_name || admin.admin.username,
        username: admin.admin.username,
      }),
      { status: 201 },
    );
  } catch (e) {
    console.error("[pengeluaran/create]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}
