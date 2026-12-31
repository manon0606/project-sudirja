import type { NextRequest } from "next/server";
import { ok, fail, bacaSesi } from "@/lib/api-helpers";
import {
  validBootstrapToken,
  validateRegister,
  findAdminByUsername,
  findAdminByEmail,
  hashPassword,
  createAdmin,
  resolveAdminAccess,
  toProfile,
} from "@/lib/auth";

function isUniqueViolation(error: unknown): error is { code: "ER_DUP_ENTRY"; message: string } {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "ER_DUP_ENTRY"
  );
}

export async function POST(request: NextRequest) {
  const sesi = await bacaSesi();
  if ("error" in sesi) return sesi.error;
  const current = sesi.admin;
  if (current && !current.isSuperadmin) return fail(403, "UNAUTHORIZED", "Hanya superadmin yang boleh mendaftarkan admin.");
  if (!current && !validBootstrapToken(request.headers.get("x-bootstrap-token"))) {
    return fail(401, "UNAUTHORIZED", "Diperlukan sesi superadmin.");
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }

  const parsed = validateRegister(body);
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", "Data registrasi tidak valid.", parsed.details);
  }
  const input = parsed.data;

  try {
    // Friendly pre-checks; the DB unique constraints remain the real guard.
    const [byUsername, byEmail] = await Promise.all([
      findAdminByUsername(input.username),
      findAdminByEmail(input.email),
    ]);
    if (byUsername) {
      return fail(409, "USERNAME_TAKEN", "Username sudah digunakan.");
    }
    if (byEmail) {
      return fail(409, "EMAIL_TAKEN", "Email sudah terdaftar.");
    }

    const admin = await createAdmin({
      username: input.username,
      email: input.email,
      passwordHash: hashPassword(input.password),
      fullName: input.fullName,
    }, !current);
    if (!admin) return fail(403, "UNAUTHORIZED", "Inisialisasi admin telah selesai.");
    const access = await resolveAdminAccess(admin);
    if (!access) throw new Error("Profil admin tidak tersedia.");
    return ok({ admin: toProfile(admin, access) }, { status: 201 });
  } catch (error) {
    // Race guard: two concurrent registers hit the unique key.
    if (isUniqueViolation(error)) {
      if (error.message.includes("uq_admins_username")) {
        return fail(409, "USERNAME_TAKEN", "Username sudah digunakan.");
      }
      if (error.message.includes("uq_admins_email")) {
        return fail(409, "EMAIL_TAKEN", "Email sudah terdaftar.");
      }
    }
    console.error("[auth/register] unexpected error:", error);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server. Coba lagi nanti.");
  }
}
