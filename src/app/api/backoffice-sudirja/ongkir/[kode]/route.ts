import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { deleteOngkir, getOngkirByKode, kecamatanExists, updateOngkir, validateUpdate } from "@/lib/ongkir-service";

type Ctx = { params: Promise<{ kode: string }> };

/** Ambil kode dari params; kosong/terlalu panjang → 422 "Kode ongkir tidak valid." */
async function kodeOngkir(ctx: Ctx): Promise<{ kode: string } | { error: ReturnType<typeof fail> }> {
  const kode = (await ctx.params).kode.trim();
  if (!kode || kode.length > 50) {
    return { error: fail(422, "VALIDATION_ERROR", "Kode ongkir tidak valid.") };
  }
  return { kode };
}

export async function GET(_r: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["pemetaan","pelanggan"]);
  if (tolak) return tolak;
  const hasil = await kodeOngkir(ctx);
  if ("error" in hasil) return hasil.error;
  const kode = hasil.kode;
  const item = await getOngkirByKode(kode);
  return item ? ok(item) : fail(404, "NOT_FOUND", "Data ongkir tidak ditemukan.");
}

export async function PATCH(request: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["pemetaan","pelanggan"]);
  if (tolak) return tolak;
  const hasil = await kodeOngkir(ctx);
  if ("error" in hasil) return hasil.error;
  const kode = hasil.kode;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const parsed = validateUpdate(body);
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", "Data ongkir tidak valid.", parsed.details);
  }
  try {
    if (parsed.data.kecamatan && await kecamatanExists(parsed.data.kecamatan, kode)) {
      return fail(409, "DUPLICATE_KECAMATAN", "Kecamatan sudah terdaftar.");
    }
    const item = await updateOngkir(kode, parsed.data);
    return item ? ok(item) : fail(404, "NOT_FOUND", "Data ongkir tidak ditemukan.");
  } catch (e) {
    console.error("[ongkir/update]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

export async function DELETE(_r: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["pemetaan","pelanggan"]);
  if (tolak) return tolak;
  const hasil = await kodeOngkir(ctx);
  if ("error" in hasil) return hasil.error;
  const deleted = await deleteOngkir(hasil.kode);
  return deleted ? ok({ message: "Data ongkir berhasil dihapus." }) : fail(404, "NOT_FOUND", "Data ongkir tidak ditemukan.");
}
