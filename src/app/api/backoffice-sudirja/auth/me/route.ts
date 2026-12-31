import { ok, fail, bacaSesi } from "@/lib/api-helpers";
import { toProfile } from "@/lib/auth";

export async function GET() {
  try {
    const sesi = await bacaSesi();
    if ("error" in sesi) return sesi.error;
    const current = sesi.admin;
    if (!current) {
      return fail(401, "UNAUTHORIZED", "Sesi tidak valid atau sudah berakhir.");
    }
    return ok({ admin: toProfile(current.admin, current) });
  } catch (error) {
    console.error("[auth/me] unexpected error:", error);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server. Coba lagi nanti.");
  }
}
