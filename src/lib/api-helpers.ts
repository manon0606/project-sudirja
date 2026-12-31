import "server-only";

import { NextResponse } from "next/server";
import type { AuthErrorCode } from "@/lib/auth-types";
import type { ProductErrorCode } from "@/lib/product-types";
import type { StokErrorCode } from "@/lib/stok-types";
import type { PromoErrorCode } from "@/lib/promo-types";
import type { PesananErrorCode } from "@/lib/pesanan-types";
import type { UserErrorCode } from "@/lib/user-types";
import type { KomisiErrorCode } from "@/lib/komisi-types";
import type { SettingsErrorCode } from "@/lib/settings-types";
import type { OngkirErrorCode } from "@/lib/ongkir-types";
import type { PelangganErrorCode } from "@/lib/pelanggan-types";
import type { SupplierErrorCode } from "@/lib/supplier-types";
import type { KonsinyasiErrorCode } from "@/lib/konsinyasi-types";
import type { PembelianErrorCode } from "@/lib/pembelian-types";
import type { PengirimanErrorCode } from "@/lib/pengiriman-types";
import type { TarikTunaiErrorCode } from "@/lib/tarik-tunai-types";
import type { PengeluaranErrorCode } from "@/lib/pengeluaran-types";
import type { ModalAwalErrorCode } from "@/lib/modal-awal-types";
import type { LaporanErrorCode } from "@/lib/laporan-types";
import type { DashboardErrorCode } from "@/lib/dashboard-types";
import type { PosErrorCode } from "@/lib/pos-types";
import { getCurrentAdmin, type CurrentAdmin } from "@/lib/auth";
import { verifyPosApiKey } from "@/lib/settings-service";
import { verifyDeviceToken } from "@/lib/device-service";

/** Cek header `X-API-Key`: key global lama (`sk_pos_…`) atau token perangkat (`dev_…`). */
async function posKeySah(request: Request): Promise<boolean> {
  const apiKey = request.headers.get("x-api-key");
  if (!apiKey) return false;
  const { valid, isOnline } = await verifyPosApiKey(apiKey);
  return isOnline && (valid || await verifyDeviceToken(apiKey));
}

export type ApiErrorCode = AuthErrorCode | ProductErrorCode | StokErrorCode | PromoErrorCode | PesananErrorCode | UserErrorCode | KomisiErrorCode | SettingsErrorCode | OngkirErrorCode | PelangganErrorCode | SupplierErrorCode | KonsinyasiErrorCode | PembelianErrorCode | PengirimanErrorCode | TarikTunaiErrorCode | PengeluaranErrorCode | ModalAwalErrorCode | LaporanErrorCode | DashboardErrorCode | PosErrorCode;

/** Success envelope: { ok: true, data }. */
export function ok<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json({ ok: true as const, data }, init);
}

/** Single consistent error envelope: { ok: false, error: { code, message, details? } }. */
export function fail(
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: unknown,
): NextResponse<{ ok: false; error: { code: ApiErrorCode; message: string; details?: unknown } }> {
  return NextResponse.json(
    { ok: false as const, error: { code, message, ...(details !== undefined ? { details } : {}) } },
    { status },
  );
}

type Gagal = { error: NextResponse };
type Izin = string | string[];

function gagalVerifikasi(): Gagal {
  // Jangan kirim detail kueri, kredensial, atau alasan internal ke klien.
  console.error("[auth] Pemeriksaan akses tidak tersedia.");
  return { error: fail(503, "INTERNAL_ERROR", "Pemeriksaan akses sementara tidak tersedia. Coba lagi nanti.") };
}

/** Null hanya untuk sesi kosong/kedaluwarsa atau akun yang tidak lagi sah. */
export async function bacaSesi(): Promise<{ admin: CurrentAdmin | null } | Gagal> {
  try {
    return { admin: await getCurrentAdmin() };
  } catch {
    return gagalVerifikasi();
  }
}

function periksaIzin(admin: CurrentAdmin, fitur: Izin): Gagal | null {
  const daftar = Array.isArray(fitur) ? fitur : [fitur];
  if (admin.isSuperadmin || daftar.some(kode => admin.permissions.includes(kode))) return null;
  return { error: fail(403, "UNAUTHORIZED", "Anda tidak memiliki akses ke fitur ini.") };
}

/** Kembalikan identitas dari pemeriksaan yang sama untuk pencatatan mutasi. */
export async function adminDenganIzin(fitur: Izin): Promise<{ admin: CurrentAdmin } | Gagal> {
  const sesi = await bacaSesi();
  if ("error" in sesi) return sesi;
  const { admin } = sesi;
  if (!admin) return { error: fail(401, "UNAUTHORIZED", "Sesi tidak valid atau sudah berakhir.") };
  return periksaIzin(admin, fitur) ?? { admin };
}

export async function tolakTanpaIzin(fitur: Izin): Promise<NextResponse | null> {
  const result = await adminDenganIzin(fitur);
  return "error" in result ? result.error : null;
}

export type Requester =
  | { kind: "admin"; admin: CurrentAdmin }
  | { kind: "pos" };

/** Cookie admin sah selalu mengikuti ACL. Jalur POS hanya untuk pemanggil tanpa sesi admin. */
export async function requireAdminOrPosKey(
  request: Request,
  fitur?: Izin,
  pesan = "Sesi tidak valid atau API key POS tidak sah.",
): Promise<Requester | Gagal> {
  const sesi = await bacaSesi();
  if ("error" in sesi) return sesi;
  const { admin } = sesi;
  if (admin) {
    const ditolak = fitur === undefined ? null : periksaIzin(admin, fitur);
    return ditolak ?? { kind: "admin", admin };
  }
  try {
    if (await posKeySah(request)) return { kind: "pos" };
  } catch {
    return gagalVerifikasi();
  }
  return { error: fail(401, "UNAUTHORIZED", pesan) };
}

export async function tolakTanpaIzinAtauPosKey(request: Request, fitur: Izin): Promise<NextResponse | null> {
  const result = await requireAdminOrPosKey(request, fitur);
  return "error" in result ? result.error : null;
}
