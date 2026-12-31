import { ok, fail, bacaSesi } from "@/lib/api-helpers";
import { listDevices } from "@/lib/device-service";

/**
 * GET /pos/device — daftar perangkat POS terdaftar (hanya metadata).
 *
 * Tanpa token plaintext — yang tampil hanya hint (`dev_a1b2…`), status aktif,
 * dan "terakhir terlihat". Hanya superadmin backoffice yang boleh memanggil.
 */
export async function GET() {
  const sesi = await bacaSesi();
  if ("error" in sesi) return sesi.error;
  const admin = sesi.admin;
  if (!admin) return fail(401, "UNAUTHORIZED", "Hanya superadmin backoffice yang boleh melihat daftar perangkat.");
  if (!admin.isSuperadmin) return fail(403, "UNAUTHORIZED", "Pengelolaan perangkat POS khusus superadmin.");
  try {
    return ok({ devices: await listDevices() });
  } catch (error) {
    console.error("[pos/device] error:", error);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server. Coba lagi nanti.");
  }
}
