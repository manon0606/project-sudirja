import { test } from "node:test";
import assert from "node:assert/strict";

import {
  labelStatusPengiriman,
  statusPembayaranAwal,
  statusPembayaranSetelahAksi,
  validasiAlasanAlihKurir,
  validasiTransisiAksi,
} from "@/lib/pengiriman-service";

// ---------------------------------------------------------------------------
// (1) Pemetaan status pesanan → label desain
// ---------------------------------------------------------------------------

test("pemetaan status pesanan → label desain", () => {
  assert.equal(labelStatusPengiriman("Menunggu Kurir"), "Siap Dikirim");
  assert.equal(labelStatusPengiriman("Diantar"), "Dalam Perjalanan");
  assert.equal(labelStatusPengiriman("Selesai"), "Terkirim");
});

// ---------------------------------------------------------------------------
// (2) Validasi transisi aksi — aksi dari status yang salah ditolak
// ---------------------------------------------------------------------------

test("aksi kirim hanya sah dari status Siap Dikirim", () => {
  assert.deepEqual(validasiTransisiAksi("Siap Dikirim", "kirim"), { ok: true });
  const dariPerjalanan = validasiTransisiAksi("Dalam Perjalanan", "kirim");
  assert.equal(dariPerjalanan.ok, false);
  const dariTerkirim = validasiTransisiAksi("Terkirim", "kirim");
  assert.equal(dariTerkirim.ok, false);
});

test("aksi selesai hanya sah dari status Dalam Perjalanan", () => {
  assert.deepEqual(validasiTransisiAksi("Dalam Perjalanan", "selesai"), { ok: true });
  const dariSiap = validasiTransisiAksi("Siap Dikirim", "selesai");
  assert.equal(dariSiap.ok, false);
  const dariTerkirim = validasiTransisiAksi("Terkirim", "selesai");
  assert.equal(dariTerkirim.ok, false);
});

test("aksi alih-kurir ditolak untuk status Terkirim, diizinkan selain itu", () => {
  const dariTerkirim = validasiTransisiAksi("Terkirim", "alih-kurir");
  assert.equal(dariTerkirim.ok, false);
  assert.deepEqual(validasiTransisiAksi("Siap Dikirim", "alih-kurir"), { ok: true });
  assert.deepEqual(validasiTransisiAksi("Dalam Perjalanan", "alih-kurir"), { ok: true });
});

// ---------------------------------------------------------------------------
// (3) Aturan status_pembayaran
// ---------------------------------------------------------------------------

test("status_pembayaran awal: Tunai → Tagih di Tempat, kredit mengikuti saldo", () => {
  assert.equal(statusPembayaranAwal("Tunai"), "Tagih di Tempat");
  assert.equal(statusPembayaranAwal("QRIS"), "Lunas");
  assert.equal(statusPembayaranAwal("Bank Transfer"), "Lunas");
  assert.equal(statusPembayaranAwal("Kredit — Bayar Bulan Depan"), "Belum Lunas");
  assert.equal(statusPembayaranAwal(" Kredit ", 0), "Lunas");
  assert.equal(statusPembayaranSetelahAksi("Belum Lunas", "selesai"), "Belum Lunas");
});

test("aksi selesai mengubah status_pembayaran menjadi Lunas", () => {
  assert.equal(statusPembayaranSetelahAksi("Tagih di Tempat", "selesai"), "Lunas");
  assert.equal(statusPembayaranSetelahAksi("Lunas", "selesai"), "Lunas");
  // Aksi lain tidak mengubah status pembayaran.
  assert.equal(statusPembayaranSetelahAksi("Tagih di Tempat", "kirim"), "Tagih di Tempat");
  assert.equal(statusPembayaranSetelahAksi("Tagih di Tempat", "alih-kurir"), "Tagih di Tempat");
});

// ---------------------------------------------------------------------------
// (4) Validasi alasan alih-kurir
// ---------------------------------------------------------------------------

test("alasan alih-kurir wajib diisi minimal 10 karakter", () => {
  assert.equal(validasiAlasanAlihKurir(undefined).ok, false);
  assert.equal(validasiAlasanAlihKurir(null).ok, false);
  assert.equal(validasiAlasanAlihKurir("").ok, false);
  assert.equal(validasiAlasanAlihKurir("pendek").ok, false);
  assert.equal(validasiAlasanAlihKurir("123456789").ok, false);

  const hasil = validasiAlasanAlihKurir("  kendala kendaraan kurir  ");
  assert.equal(hasil.ok, true);
  if (hasil.ok) assert.equal(hasil.alasan, "kendala kendaraan kurir");

  const pas = validasiAlasanAlihKurir("1234567890");
  assert.equal(pas.ok, true);
});
