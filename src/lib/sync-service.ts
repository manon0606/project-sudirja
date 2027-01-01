import "server-only";

import { query } from "@/lib/db";
import type { RowDataPacket } from "mysql2/promise";
import {
  SYNC_ENTITIES,
  SYNC_SCHEMA_VERSION,
  type SyncEntity,
  type IndeksSinkron,
  type SyncMetaDTO,
  type SyncProdukDTO,
  type SyncProdukSatuanDTO,
  type SyncPromoDTO,
  type SyncPullResponse,
  type SyncPushInput,
  type SyncPushItemResult,
  type SyncPushKreditPembayaran,
  type SyncPushPesanan,
  type SyncPushResponse,
  type SyncPushRetur,
  type SyncPushShift,
  type SyncStokDTO,
} from "@/lib/sync-types";
import {
  addKreditPembayaranTx,
  createPesananTx,
  createReturTx,
  KonflikRetur,
} from "@/lib/pesanan-service";
import { catatApproval } from "@/lib/pos-service";
import { bukaShift, tutupShift, catatKas } from "@/lib/shift-service";

/** Batas baris per entitas per pull — cegah satu respons membengkak tanpa batas. */
const DEFAULT_LIMIT = 2000;
const MAX_LIMIT = 5000;

/** Semua tabel dibatasi rentang ID yang sama. Jangan pakai cursor waktu
 * delta untuk menentukan penghapusan karena baris lama tidak ikut delta. */
export async function indeksSinkron(setelah: number, limit = DEFAULT_LIMIT): Promise<IndeksSinkron> {
  const batas = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(limit)));
  const baca = async (sql: string) =>
    (await query<RowDataPacket[]>(sql, [setelah, batas + 1])).rows;
  const [produk, satuan, promo, stok] = await Promise.all([
    baca("SELECT id FROM produk WHERE id > ? ORDER BY id LIMIT ?"),
    baca("SELECT id FROM produk_satuan WHERE id > ? ORDER BY id LIMIT ?"),
    baca("SELECT id FROM promo WHERE id > ? ORDER BY id LIMIT ?"),
    baca("SELECT id, produk_satuan_id, qty FROM stok WHERE id > ? ORDER BY id LIMIT ?"),
  ]);
  const penuh = [produk, satuan, promo, stok].filter((rows) => rows.length > batas);
  const lanjut = penuh.length ? Math.min(...penuh.map((rows) => Number(rows[batas - 1].id))) : null;
  const dalamHalaman = (r: RowDataPacket) => lanjut === null || r.id <= lanjut;
  const ids = (rows: RowDataPacket[]) => rows.filter(dalamHalaman).map((r) => Number(r.id));
  return {
    versi: 1, setelah, lanjut,
    produk: ids(produk), produkSatuan: ids(satuan), promo: ids(promo),
    stok: stok.filter(dalamHalaman).map((r) => [Number(r.id), Number(r.produk_satuan_id), Number(r.qty)]),
  };
}

function iso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

/** Ambil `id` dari hasil service apa pun bentuknya (DTO selalu punya `id`). */
function idDari(x: unknown): number | null {
  const id = (x as { id?: unknown } | null)?.id;
  return typeof id === "number" ? id : null;
}

export async function getSyncMeta(): Promise<SyncMetaDTO> {
  return {
    serverTime: new Date().toISOString(),
    entities: [...SYNC_ENTITIES],
    schemaVersion: SYNC_SCHEMA_VERSION,
  };
}

interface ProdukRow extends RowDataPacket {
  id: number; sku: string; nama: string; deskripsi: string | null; gambar_url: string | null;
  kategori_id: number; merk_id: number; status: "active" | "inactive"; updated_at: Date | string;
}
interface ProdukSatuanRow extends RowDataPacket {
  id: number; produk_id: number; satuan_id: number; kode_item: string; harga: string; updated_at: Date | string;
}
interface StokRow extends RowDataPacket {
  id: number; produk_satuan_id: number; qty: number; buffer_stok: number; batas_bawah: number | null;
  updated_at: Date | string;
}
interface PromoRow extends RowDataPacket {
  id: number; kode: string; nama: string; tipe: string; deskripsi: string | null;
  nilai_diskon: string; minimal_belanja: string; maksimal_diskon: string | null;
  tanggal_mulai: Date | string; tanggal_berakhir: Date | string;
  batas_kuota: number; jumlah_digunakan: number; is_active: number; updated_at: Date | string;
}

type Posisi = { waktu: string; id: number };
interface CursorPull {
  since: string | null;
  next: string;
  posisi: Partial<Record<SyncEntity, Posisi>>;
}

function bacaCursor(raw: string): CursorPull {
  try {
    if (raw.length > 2048 || !/^[a-zA-Z0-9_-]+$/.test(raw)) throw new Error();
    const data: CursorPull = JSON.parse(Buffer.from(raw, "base64url").toString());
    if (typeof data.next !== "string" || new Date(data.next).toISOString() !== data.next ||
        (data.since !== null && (typeof data.since !== "string" || !Number.isFinite(Date.parse(data.since)))) ||
        !Object.keys(data.posisi).length) throw new Error();
    for (const [key, value] of Object.entries(data.posisi)) {
      if (!SYNC_ENTITIES.some((k) => k === key) || !Number.isSafeInteger(value.id) || value.id < 1 ||
          typeof value.waktu !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6}$/.test(value.waktu) ||
          !Number.isFinite(Date.parse(value.waktu.replace(" ", "T") + "Z"))) throw new Error();
    }
    return data;
  } catch {
    throw new Error("Parameter `cursor` tidak valid.");
  }
}

/** Setiap entitas punya batas sendiri. Pertahankan presisi MySQL hingga mikrodetik. */
export async function pullDelta(since: string | null, limit = DEFAULT_LIMIT, cursor?: string): Promise<SyncPullResponse> {
  const batas = Math.min(Math.max(Math.trunc(limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const lanjut = cursor ? bacaCursor(cursor) : null;
  if (lanjut && since && since !== lanjut.since) throw new Error("Parameter `since` berbeda dari cursor.");
  if (lanjut) since = lanjut.since;
  const sejak = since ? new Date(since) : null;
  if (sejak && !Number.isFinite(sejak.getTime())) throw new Error("Parameter `since` bukan waktu ISO-8601 yang valid.");

  // Gunakan jam DB dan ulangi detik awal pada siklus berikutnya (TIMESTAMP tanpa pecahan).
  const next = lanjut?.next ?? iso((await query<RowDataPacket[]>("SELECT UTC_TIMESTAMP() AS mulai")).rows[0].mulai);
  const posisi: CursorPull["posisi"] = {};
  async function halaman<T extends RowDataPacket>(entity: SyncEntity, tabel: string, kolom: string): Promise<T[]> {
    const awal = lanjut?.posisi[entity];
    if (lanjut && !awal) return [];
    const filter = awal ? "(updated_at > ? OR (updated_at = ? AND id > ?))"
      : sejak ? "updated_at >= ?" : "1=1";
    const params = awal ? [awal.waktu, awal.waktu, awal.id] : sejak ? [sejak] : [];
    const { rows } = await query<(T & { waktu: string })[]>(
      `SELECT ${kolom}, updated_at, DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s.%f') AS waktu
       FROM ${tabel} WHERE ${filter} AND updated_at < DATE_ADD(?, INTERVAL 1 SECOND)
       ORDER BY updated_at ASC, id ASC LIMIT ?`,
      [...params, new Date(next), batas + 1],
    );
    if (rows.length > batas) {
      rows.pop();
      const akhir = rows[rows.length - 1];
      posisi[entity] = { waktu: akhir.waktu, id: akhir.id };
    }
    return rows;
  }

  const [p, ps, s, pr] = await Promise.all([
    halaman<ProdukRow>("produk", "produk", "id, sku, nama, deskripsi, gambar_url, kategori_id, merk_id, status"),
    halaman<ProdukSatuanRow>("produkSatuan", "produk_satuan", "id, produk_id, satuan_id, kode_item, harga"),
    halaman<StokRow>("stok", "stok", "id, produk_satuan_id, qty, buffer_stok, batas_bawah"),
    halaman<PromoRow>("promo", "promo", `id, kode, nama, tipe, deskripsi, nilai_diskon, minimal_belanja,
      maksimal_diskon, tanggal_mulai, tanggal_berakhir, batas_kuota, jumlah_digunakan, is_active`),
  ]);

  const produk: SyncProdukDTO[] = p.map((r) => ({
    id: r.id, sku: r.sku, nama: r.nama, deskripsi: r.deskripsi, gambarUrl: r.gambar_url,
    kategoriId: r.kategori_id, merkId: r.merk_id, status: r.status, updatedAt: iso(r.updated_at),
  }));
  const produkSatuan: SyncProdukSatuanDTO[] = ps.map((r) => ({
    id: r.id, produkId: r.produk_id, satuanId: r.satuan_id, kodeItem: r.kode_item,
    harga: r.harga, updatedAt: iso(r.updated_at),
  }));
  const stok: SyncStokDTO[] = s.map((r) => ({
    id: r.id, produkSatuanId: r.produk_satuan_id, qty: r.qty, bufferStok: r.buffer_stok,
    batasBawah: r.batas_bawah, updatedAt: iso(r.updated_at),
  }));
  const promo: SyncPromoDTO[] = pr.map((r) => ({
    id: r.id, kode: r.kode, nama: r.nama, tipe: r.tipe, deskripsi: r.deskripsi,
    nilaiDiskon: r.nilai_diskon, minimalBelanja: r.minimal_belanja, maksimalDiskon: r.maksimal_diskon,
    tanggalMulai: iso(r.tanggal_mulai), tanggalBerakhir: iso(r.tanggal_berakhir),
    batasKuota: r.batas_kuota, jumlahDigunakan: r.jumlah_digunakan,
    isActive: r.is_active === 1, updatedAt: iso(r.updated_at),
  }));

  const counts: Record<SyncEntity, number> = {
    produk: produk.length,
    produkSatuan: produkSatuan.length,
    stok: stok.length,
    promo: promo.length,
  };
  const truncated = SYNC_ENTITIES.filter((k) => posisi[k]);
  const nextCursor = truncated.length
    ? Buffer.from(JSON.stringify({ since, next, posisi })).toString("base64url") : null;

  return { next, nextCursor, since, counts, truncated, produk, produkSatuan, stok, promo };
}

function gagal(key: string, e: unknown): SyncPushItemResult {
  return {
    key,
    status: "failed",
    duplicate: false,
    id: null,
    message: e instanceof Error ? e.message : String(e),
  };
}

/**
 * Push batch transaksi + persetujuan dari satu perangkat.
 *
 * Tiap item diproses independen — satu item gagal tidak membatalkan sisanya,
 * dan tiap idempotensi key (`noPesanan` / `noRetur` / `clientRef`) yang sudah
 * tercatat dilaporkan `duplicate: true` tanpa menulis ulang.
 */
function waktuOffline(nilai: unknown): Date | null {
  if (nilai == null) return null;
  if (typeof nilai !== "string" || !/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/.test(nilai)
    || !Number.isFinite(Date.parse(nilai))) throw new Error("Waktu transaksi tidak valid.");
  return new Date(nilai);
}

function kodeShift(nilai: unknown): string | null {
  if (nilai == null) return null;
  if (typeof nilai !== "string" || !nilai.trim() || nilai.trim().length > 64) throw new Error("Kode shift tidak valid.");
  return nilai.trim();
}

export async function pushBatch(input: SyncPushInput, sumber: "langsung" | "sinkron"): Promise<SyncPushResponse> {
  const serverTime = new Date().toISOString();
  const hasilPesanan: SyncPushItemResult[] = [];
  const hasilRetur: SyncPushItemResult[] = [];
  const hasilKredit: SyncPushItemResult[] = [];
  const hasilShift: SyncPushItemResult[] = [];
  const hasilApproval: SyncPushItemResult[] = [];

  // Satu antrean perangkat bisa memuat transaksi beserta angsuran dan retur.
  // Jangan kaitkan anak ke transaksi perangkat lain bila nomor induk bentrok.
  const nomorServer = new Map<string, string | null>();
  function nomorInduk(key: string) {
    const no = nomorServer.get(key);
    if (no === null) throw new Error("Pesanan induk gagal atau nomor ambigu. Sinkronkan ulang.");
    return no ?? key;
  }

  for (const p of (input.pesanan ?? []) as SyncPushPesanan[]) {
    // `key` SELALU nomor pesanan dari perangkat — dipakai POS untuk mencocokkan
    // hasil dengan antrean lokalnya (lihat sync.rs: `hasil["key"]`).
    const key = (p.noPesanan ?? "").trim();
    const localId = typeof p.localId === "string" ? p.localId.trim() : "";
    if (!key && !localId) {
      hasilPesanan.push({ key: "", status: "failed", duplicate: false, id: null, message: "noPesanan wajib diisi." });
      continue;
    }
    try {
      // Idempotensi ditangani createPesananTx: `localId` diperiksa lebih dulu
      // (penjualan perangkat lain tidak pernah dianggap duplikat), baru fallback
      // `noPesanan`. Bila nomor bentrok dengan transaksi perangkat LAIN, pesanan
      // dibuat dengan nomor BARU dari generator server dan `noPesanan` hasil
      // dikirim balik agar POS bisa menyelaraskan nomor lokalnya.
      const hasil = await createPesananTx(p, {
        nama: (p.kasirNama ?? "").trim(),
        username: (p.kasirUsername ?? "").trim(),
      }, sumber, kodeShift(p.kodeShift));
      if (!hasil) throw new Error("Transaksi gagal dicatat.");
      const nomor = hasil.pesanan.noPesanan;
      nomorServer.set(key, nomorServer.has(key) && nomorServer.get(key) !== nomor ? null : nomor);
      hasilPesanan.push({
        key,
        status: "ok",
        duplicate: hasil.duplicate,
        id: hasil.pesanan.id,
        message: null,
        noPesanan: hasil.pesanan.noPesanan,
      });
    } catch (e) {
      nomorServer.set(key, null);
      hasilPesanan.push(gagal(key, e));
    }
  }

  // Catat uang yang sudah diterima di perangkat sebelum menghitung refund.
  for (const k of (input.kreditPembayaran ?? []) as SyncPushKreditPembayaran[]) {
    const key = (k.clientRef ?? "").trim();
    const induk = (k.noPesanan ?? "").trim();
    if (!key || !induk) {
      hasilKredit.push({ key, status: "failed", duplicate: false, id: null, message: "noPesanan & clientRef wajib diisi." });
      continue;
    }
    try {
      const dicatatOleh =
        String((k as { dicatatOleh?: unknown }).dicatatOleh ?? "").trim() || "pos";
      const hasil = await addKreditPembayaranTx(nomorInduk(induk), k, dicatatOleh, kodeShift(k.kodeShift), waktuOffline(k.terjadiAt));
      if (!hasil) throw new Error(`Pesanan ${induk} tidak ditemukan atau bukan kredit.`);
      hasilKredit.push({ key, status: "ok", duplicate: hasil.duplicate, id: hasil.kredit.id, message: null });
    } catch (e) {
      hasilKredit.push(gagal(key, e));
    }
  }

  for (const r of (input.retur ?? []) as SyncPushRetur[]) {
    const key = (r.noRetur ?? "").trim();
    const induk = (r.noPesanan ?? "").trim();
    if (!key || !induk) {
      hasilRetur.push({ key, status: "failed", duplicate: false, id: null, message: "noPesanan & noRetur wajib diisi." });
      continue;
    }
    try {
      const hasil = await createReturTx(nomorInduk(induk), r, undefined, kodeShift(r.kodeShift), waktuOffline(r.terjadiAt));
      if (!hasil) throw new Error(`Pesanan ${induk} tidak ditemukan.`);
      hasilRetur.push({
        key,
        status: "ok",
        duplicate: !hasil.created,
        id: idDari(hasil.retur),
        message: null,
      });
    } catch (e) {
      const hasil = gagal(key, e);
      if (e instanceof KonflikRetur) {
        hasil.code = "RETUR_CONFLICT";
        hasil.message = `Konflik retur ${key} (${induk}). ${e.message} Rekonsiliasi manual diperlukan.`;
      }
      hasilRetur.push(hasil);
    }
  }

  // Kegagalan satu shift tidak boleh menghalangi kasir lain dalam batch ini.
  const tertahan = new Set<string>();
  function tahanGagal(items: { kodeShift?: string | null }[], hasil: SyncPushItemResult[]) {
    hasil.forEach((r, i) => {
      const kode = items[i]?.kodeShift;
      if (r.status === "failed" && typeof kode === "string") tertahan.add(kode.trim().toLowerCase());
    });
  }
  tahanGagal(input.pesanan ?? [], hasilPesanan);
  tahanGagal(input.kreditPembayaran ?? [], hasilKredit);
  tahanGagal(input.retur ?? [], hasilRetur);
  const gagalBuka = new Set<string>();
  const shifts = (input.shift ?? []) as SyncPushShift[];
  const teks = (nilai: unknown) => typeof nilai === "string" ? nilai.trim() : "";
  const kasTerakhir = new Map<string, number>();
  shifts.forEach((item, i) => {
    if (teks(item?.aksi) === "kas") kasTerakhir.set(teks(item.kode).toLowerCase(), i);
  });
  for (const [index, s2] of shifts.entries()) {
    const key = teks(s2?.clientRef);
    const aksi = teks(s2?.aksi);
    const grup = teks(s2?.kode).toLowerCase();
    try {
      if (!key || !aksi) throw new Error("aksi & clientRef wajib diisi.");
      if (gagalBuka.has(grup)) throw new Error("Pembukaan shift belum berhasil.");
      if (aksi === "buka") {
        const deviceId = (s2.deviceId ?? "").trim() || (input.deviceId ?? "").trim();
        const cashierUsername = (s2.cashierUsername ?? "").trim();
        const cashierNama = (s2.cashierNama ?? "").trim();
        const openingBalance = Number(s2.openingBalance ?? NaN);
        if (!deviceId) throw new Error("deviceId wajib diisi untuk buka shift.");
        if (!cashierUsername || !cashierNama) throw new Error("cashierUsername & cashierNama wajib diisi.");
        if (!Number.isFinite(openingBalance) || openingBalance < 0) throw new Error("openingBalance harus angka ≥ 0.");
        const hasil = await bukaShift({
          kode: typeof s2.kode === "string" && s2.kode.trim() ? s2.kode.trim() : null,
          deviceId,
          cashierUsername,
          cashierNama,
          openingBalance: String(openingBalance),
          clientRef: key,
          openedAt: typeof s2.openedAt === "string" && s2.openedAt.trim() ? s2.openedAt.trim() : null,
        });
        hasilShift.push({ key, status: "ok", duplicate: !hasil.created, id: hasil.shift.id, message: null });
      } else if (aksi === "tutup") {
        const kode = (s2.kode ?? "").trim();
        const closingBalance = Number(s2.closingBalance ?? NaN);
        if (!kode) throw new Error("kode shift wajib diisi untuk tutup shift.");
        if (!Number.isFinite(closingBalance) || closingBalance < 0) throw new Error("closingBalance harus angka ≥ 0.");
        if (tertahan.has(grup) || (kasTerakhir.get(grup) ?? -1) > index) {
          throw new Error("Penutupan ditunda sampai transaksi dan kas shift berhasil disinkronkan.");
        }
        const hasil = await tutupShift({
          kode,
          closingBalance: String(closingBalance),
          setoran: s2.setoran != null && String(s2.setoran).trim() !== "" ? String(s2.setoran) : null,
          catatan: typeof s2.catatan === "string" && s2.catatan.trim() ? s2.catatan.trim() : null,
          clientRef: key,
          closedAt: typeof s2.closedAt === "string" && s2.closedAt.trim() ? s2.closedAt.trim() : null,
        });
        hasilShift.push({ key, status: "ok", duplicate: hasil.duplicate, id: hasil.shift.id, message: null });
      } else if (aksi === "kas") {
        const kode = (s2.kode ?? "").trim();
        const tipe = (s2.tipe ?? "").trim();
        const jumlah = Number(s2.jumlah ?? NaN);
        const dicatatOleh = (s2.dicatatOleh ?? "").trim() || (s2.cashierNama ?? "").trim() || "pos";
        if (!kode) throw new Error("kode shift wajib diisi untuk catat kas.");
        if (tipe !== "masuk" && tipe !== "keluar") throw new Error("tipe kas harus 'masuk' atau 'keluar'.");
        if (!Number.isFinite(jumlah) || jumlah <= 0) throw new Error("jumlah kas harus angka lebih dari nol.");
        const hasil = await catatKas({
          kode,
          tipe,
          jumlah: String(jumlah),
          catatan: typeof s2.catatan === "string" && s2.catatan.trim() ? s2.catatan.trim() : null,
          dicatatOleh,
          clientRef: key,
          occurredAt: typeof s2.occurredAt === "string" && s2.occurredAt.trim() ? s2.occurredAt.trim() : null,
        });
        hasilShift.push({ key, status: "ok", duplicate: hasil.duplicate, id: hasil.kas.id, message: null });
      } else {
        throw new Error("Aksi shift tidak dikenal.");
      }
    } catch (e) {
      if (aksi === "buka") gagalBuka.add(grup);
      tertahan.add(grup);
      hasilShift.push(gagal(key, e));
    }
  }

  for (const a of input.approval ?? []) {
    const key = (a.clientRef ?? "").trim();
    if (!key || !(a.aksi ?? "").trim() || !(a.username ?? "").trim()) {
      hasilApproval.push({ key, status: "failed", duplicate: false, id: null, message: "username, aksi, dan clientRef wajib diisi." });
      continue;
    }
    try {
      const logId = await catatApproval({
        aksi: a.aksi,
        refNo: a.refNo ?? null,
        catatan: a.catatan ?? null,
        dimintaOleh: a.dimintaOleh ?? null,
        disetujuiOleh: a.username,
        disetujuiNama: a.fullName ?? a.username,
        clientRef: key,
        metode: "pin_offline",
      });
      hasilApproval.push({ key, status: "ok", duplicate: false, id: logId, message: null });
    } catch (e) {
      hasilApproval.push(gagal(key, e));
    }
  }

  return {
    serverTime,
    pesanan: hasilPesanan,
    retur: hasilRetur,
    kreditPembayaran: hasilKredit,
    shift: hasilShift,
    approval: hasilApproval,
  };
}
