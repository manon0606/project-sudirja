import type { NextRequest } from "next/server";
import { ok, fail, requireAdmin, isPosRequest, tolakTanpaIzinAtauPosKey, tolakTanpaIzin } from "@/lib/api-helpers";
import { getCurrentAdmin } from "@/lib/auth";
import { query } from "@/lib/db";
import { verifyPosApiKey } from "@/lib/settings-service";
import type { RowDataPacket } from "mysql2/promise";
import {
  listPesanan,
  parsePesananListParams,
  createPesananTx,
} from "@/lib/pesanan-service";

const VALID_METODE = ["Tunai", "QRIS", "Bank Transfer", "Kredit"];

/** GET /pesanan — list pesanan (pagination, search, filter status/tanggal, sort). */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (!admin && !(await isPosRequest())) return fail(401, "UNAUTHORIZED", "Sesi tidak valid atau API key POS tidak sah.");
  const tolakGet = await tolakTanpaIzinAtauPosKey(request, ["pesanan","commerce"]);
  if (tolakGet) return tolakGet;
  try {
    const opts = parsePesananListParams(request.nextUrl.searchParams);
    const result = await listPesanan(opts);
    return ok(result);
  } catch (error) {
    console.error("[pesanan/list] error:", error);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server. Coba lagi nanti.");
  }
}

/**
 * POST /pesanan — buat pesanan manual. Body: { items, metodeBayar, ... }
 * Auth: session admin ATAU API key POS (header X-API-Key) saat mode online.
 * Saat via API key, identitas kasir diambil dari body { kasirNama, kasirUsername }.
 */
export async function POST(request: NextRequest) {
  const current = await requireAdmin();
  const apiKey = request.headers.get("x-api-key");
  if (!current) {
    const keyResult = await verifyPosApiKey(apiKey);
    if (!keyResult.valid) {
      return fail(401, "UNAUTHORIZED", "API key tidak valid atau mode online nonaktif.");
    }
  }
  if (current) {
    const tolak = await tolakTanpaIzin(["pesanan", "commerce"]);
    if (tolak) return tolak;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const b = (body ?? {}) as Record<string, unknown>;

  if (!Array.isArray(b.items) || b.items.length === 0) {
    return fail(422, "VALIDATION_ERROR", "Minimal 1 produk harus ditambahkan.");
  }
  const metodeBayar = typeof b.metodeBayar === "string" ? b.metodeBayar.trim() : "";
  if (!metodeBayar) {
    return fail(422, "VALIDATION_ERROR", "Metode pembayaran wajib dipilih.");
  }
  const isKredit = metodeBayar.toLowerCase().startsWith("kredit") || VALID_METODE.includes(metodeBayar) && metodeBayar === "Kredit";
  const periodeKredit = isKredit && typeof b.periodeKredit === "string" && b.periodeKredit.trim()
    ? b.periodeKredit.trim()
    : null;

  const items: Array<{ produkId?: number | null; produkSatuanId?: number | null; namaProduk: string; qty: number; harga: number }> = [];
  const details: Record<string, string> = {};
  b.items.forEach((raw, index) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const label = `items[${index}]`;
    const namaProduk = typeof r.namaProduk === "string" ? r.namaProduk.trim() : "";
    const qty = typeof r.qty === "number" ? r.qty : Number(r.qty);
    const harga = typeof r.harga === "number" ? r.harga : Number(r.harga);
    if (!namaProduk) {
      details[label] = "Nama produk wajib diisi.";
      return;
    }
    if (!Number.isInteger(qty) || qty < 1) {
      details[label] = "Qty wajib angka bulat >= 1.";
      return;
    }
    if (!Number.isFinite(harga) || harga < 0) {
      details[label] = "Harga wajib angka >= 0.";
      return;
    }
    const rawPs = r.produkSatuanId;
    const produkSatuanId = typeof rawPs === "number" && Number.isInteger(rawPs) && rawPs > 0
      ? rawPs
      : typeof rawPs === "string" && rawPs
        ? Number(rawPs)
        : null;
    items.push({
      produkId: typeof r.produkId === "number" ? r.produkId : null,
      produkSatuanId,
      namaProduk,
      qty,
      harga,
    });
  });
  if (Object.keys(details).length > 0) {
    return fail(422, "VALIDATION_ERROR", "Data pesanan tidak valid.", details);
  }

  let uangDiterima = 0;
  if (b.uangDiterima !== undefined) {
    uangDiterima = typeof b.uangDiterima === "number" ? b.uangDiterima : Number(b.uangDiterima);
    if (!Number.isFinite(uangDiterima) || uangDiterima < 0) {
      return fail(422, "VALIDATION_ERROR", "Uang diterima wajib angka >= 0.", { uangDiterima: "Uang diterima wajib angka >= 0." });
    }
  }

  // Cek stok: produk dengan stok 0 tidak boleh masuk pesanan.
  const produkIds = [...new Set(
    items
      .map((it) => it.produkId)
      .filter((id): id is number => typeof id === "number" && id > 0),
  )];
  if (produkIds.length > 0) {
    const stokMap = new Map<number, number>();
    const { rows: stokRows } = await query<RowDataPacket[]>(
      `SELECT p.id AS produk_id,
              COALESCE((SELECT SUM(st.qty) FROM stok st
                        JOIN produk_satuan ps ON ps.id = st.produk_satuan_id
                        WHERE ps.produk_id = p.id), 0) AS stok
       FROM produk p WHERE p.id IN (${produkIds.map(() => "?").join(",")})`,
      produkIds,
    );
    for (const r of stokRows as RowDataPacket[]) {
      stokMap.set(Number(r.produk_id), Number(r.stok));
    }
    for (const it of items) {
      if (typeof it.produkId === "number" && it.produkId > 0) {
        const stok = stokMap.get(it.produkId) ?? 0;
        if (stok <= 0) {
          return fail(422, "VALIDATION_ERROR", `Produk "${it.namaProduk}" stok habis (0) dan tidak dapat ditambahkan ke pesanan.`, {
            stok: `Stok ${it.namaProduk} = 0.`,
          });
        }
      }
    }
  }

  try {
    let kasir: { nama: string; username: string };
    if (current) {
      const admin = (await getCurrentAdmin())!.admin;
      kasir = { nama: admin.full_name, username: admin.username };
    } else {
      // POS via API key — identitas kasir dikirim body (jika ada).
      kasir = {
        nama: typeof b.kasirNama === "string" && b.kasirNama.trim() ? b.kasirNama.trim() : "POS",
        username: typeof b.kasirUsername === "string" && b.kasirUsername.trim() ? b.kasirUsername.trim() : "pos",
      };
    }
    // Kunci idempotensi push offline: `noPesanan` + `localId` diteruskan ke
    // createPesananTx yang memeriksa keduanya (localId lebih dulu) sehingga
    // transaksi yang sama tidak dibuat dua kali dan penjualan perangkat lain
    // tidak pernah dianggap duplikat.
    const noPesananPos =
      typeof b.noPesanan === "string" && b.noPesanan.trim() ? b.noPesanan.trim().slice(0, 32) : null;
    const angkaAtauNull = (v: unknown): number | string | null =>
      v === undefined || v === null || v === "" ? null : (typeof v === "number" ? v : String(v));

    const hasil = await createPesananTx(
      {
        items,
        metodeBayar,
        periodeKredit,
        voucher: typeof b.voucher === "string" && b.voucher.trim() ? b.voucher.trim() : null,
        uangDiterima,
        catatan: typeof b.catatan === "string" ? b.catatan.trim() : null,
        // Cash in/out opsional dari POS (laporan keuangan).
        cashIn: b.cashIn !== undefined && b.cashIn !== null && b.cashIn !== "" ? Number(b.cashIn) : undefined,
        cashOut: b.cashOut !== undefined && b.cashOut !== null && b.cashOut !== "" ? Number(b.cashOut) : undefined,
        // Asal: offline (default) / commerce. Commerce WAJIB pelangganId (dari master pelanggan).
        asal: b.asal === "commerce" ? "commerce" : "offline",
        pelangganId: b.pelangganId !== undefined && b.pelangganId !== null && b.pelangganId !== ""
          ? Number(b.pelangganId)
          : undefined,
        // Tambahan POS: kunci idempotensi + waktu transaksi asli di perangkat.
        noPesanan: noPesananPos,
        terjadiAt: typeof b.terjadiAt === "string" && b.terjadiAt.trim() ? b.terjadiAt.trim() : null,
        // Diskon & pembayaran eksplisit dari perangkat POS (lihat CreatePesananInput).
        diskonAmount: angkaAtauNull(b.diskonAmount),
        diskonPersen: angkaAtauNull(b.diskonPersen),
        subtotal: angkaAtauNull(b.subtotal),
        bayarTunai: angkaAtauNull(b.bayarTunai),
        bayarQris: angkaAtauNull(b.bayarQris),
        localId: typeof b.localId === "string" && b.localId.trim() ? b.localId.trim().slice(0, 64) : null,
      },
      kasir,
    );
    if (!hasil) return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
    // Push ulang (nomor/localId sudah tercatat) → 200; transaksi baru → 201.
    return ok(hasil.pesanan, { status: hasil.duplicate ? 200 : 201 });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("VOUCHER_INVALID:")) {
      const message = error.message.slice("VOUCHER_INVALID:".length);
      return fail(422, "INVALID_VOUCHER", message);
    }
    const msg = error instanceof Error ? error.message : "";
    if (msg === "PELANGGAN_REQUIRED") {
      return fail(422, "VALIDATION_ERROR", "Pesanan commerce wajib memilih pelanggan dari daftar pelanggan.");
    }
    if (msg === "PELANGGAN_NOT_FOUND") {
      return fail(422, "VALIDATION_ERROR", "Pelanggan terkait tidak ditemukan.");
    }
    console.error("[pesanan/create] error:", error);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server. Coba lagi nanti.");
  }
}
