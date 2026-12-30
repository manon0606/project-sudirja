import { test } from "node:test";
import assert from "node:assert/strict";

import {
  NomorTabrakError,
  acakSuffixNomor,
  filterBulanIni,
  formatNoPengeluaran,
  generateNoPengeluaran,
  isValidNoPengeluaran,
  isValidTanggalPengeluaran,
  simpanDenganNomorUnik,
  totalBulanIni,
  validatePengeluaran,
  ymdWib,
} from "@/lib/pengeluaran-service";

/** Sumber acak deterministik: menghasilkan karakter `suffix` berurutan. */
function randDari(suffix: string): () => number {
  let i = 0;
  return () => {
    const ch = suffix[i++ % suffix.length];
    const idx = ch >= "0" && ch <= "9" ? 26 + Number(ch) : ch.charCodeAt(0) - 65;
    return (idx + 0.5) / 36;
  };
}

const INPUT_VALID = {
  tanggal: "2026-12-19",
  keterangan: "Keperluan keluarga pemilik",
  jumlah: 250000,
  catatan: "Dibayar tunai",
};

// ---------------------------------------------------------------------------
// 1. Validasi — pesan persis desain
// ---------------------------------------------------------------------------

test("validasi: keterangan wajib diisi (pesan persis desain)", () => {
  for (const keterangan of ["", "   ", undefined, null, 123]) {
    const hasil = validatePengeluaran({ ...INPUT_VALID, keterangan });
    assert.equal(hasil.ok, false);
    assert.equal(hasil.message, "Keterangan pengeluaran wajib diisi");
    assert.equal(hasil.details?.keterangan, "Keterangan pengeluaran wajib diisi");
  }
});

test("validasi: tanggal harus tanggal kalender valid (pesan persis desain)", () => {
  for (const tanggal of ["", "31-12-2026", "2026-02-30", "2026-13-01", "20261219", "2026-12-19T00:00:00Z", undefined]) {
    const hasil = validatePengeluaran({ ...INPUT_VALID, tanggal });
    assert.equal(hasil.ok, false);
    assert.equal(hasil.message, "Tanggal pengeluaran tidak valid");
    assert.equal(hasil.details?.tanggal, "Tanggal pengeluaran tidak valid");
  }
  assert.equal(isValidTanggalPengeluaran("2026-12-19"), true);
  assert.equal(isValidTanggalPengeluaran("2024-02-29"), true); // kabisat
  assert.equal(isValidTanggalPengeluaran("2026-02-29"), false);
});

test("validasi: nominal harus rupiah bulat lebih dari 0 (pesan persis desain)", () => {
  for (const jumlah of [0, -5, 10.5, "abc", "", null, undefined, NaN, Infinity]) {
    const hasil = validatePengeluaran({ ...INPUT_VALID, jumlah });
    assert.equal(hasil.ok, false);
    assert.equal(hasil.message, "Nominal harus berupa rupiah bulat lebih dari 0");
    assert.equal(hasil.details?.jumlah, "Nominal harus berupa rupiah bulat lebih dari 0");
  }
});

test("validasi: batas tepat 200/500 diterima (trim berlaku)", () => {
  const hasil = validatePengeluaran({
    tanggal: "2026-12-19",
    keterangan: `  ${"K".repeat(200)}  `,
    jumlah: 15000,
    catatan: `  ${"C".repeat(500)}  `,
  });
  assert.equal(hasil.ok, true);
  assert.ok(hasil.data);
  assert.equal(hasil.data.keterangan.length, 200);
  assert.equal(hasil.data.catatan?.length, 500);
  assert.equal(hasil.data.tanggal, "2026-12-19");
  assert.equal(hasil.data.jumlah, 15000);

  const tanpaCatatan = validatePengeluaran({ ...INPUT_VALID, catatan: "   " });
  assert.equal(tanpaCatatan.ok, true);
  assert.equal(tanpaCatatan.data?.catatan, null);
});

test("validasi: keterangan > 200 & catatan > 500 ditolak (bukan dipotong diam-diam)", () => {
  const kepanjangan = validatePengeluaran({
    tanggal: "2026-12-19",
    keterangan: "K".repeat(201),
    jumlah: 15000,
  });
  assert.equal(kepanjangan.ok, false);
  assert.equal(kepanjangan.details?.keterangan, "Keterangan maksimal 200 karakter.");

  const catatanPanjang = validatePengeluaran({
    tanggal: "2026-12-19",
    keterangan: "Belanja",
    jumlah: 15000,
    catatan: "C".repeat(501),
  });
  assert.equal(catatanPanjang.ok, false);
  assert.equal(catatanPanjang.details?.catatan, "Catatan maksimal 500 karakter.");
});

test("validasi: pesan pertama mengikuti urutan desain (keterangan → tanggal → nominal)", () => {
  const hasil = validatePengeluaran({ tanggal: "31-12-2026", keterangan: "", jumlah: 0 });
  assert.equal(hasil.ok, false);
  assert.equal(hasil.message, "Keterangan pengeluaran wajib diisi");
});

// ---------------------------------------------------------------------------
// 2. Nomor EXP-YYYYMMDD-XXXXXXXX + retry bila tabrak
// ---------------------------------------------------------------------------

test("nomor: format EXP-YYYYMMDD-XXXXXXXX (panjang & pola)", () => {
  const no = formatNoPengeluaran("20261219", "ABCD1234");
  assert.equal(no, "EXP-20261219-ABCD1234");
  assert.equal(no.length, 21);
  assert.ok(isValidNoPengeluaran(no));
  assert.ok(/^EXP-\d{8}-[A-Z0-9]{8}$/.test(no));

  const acak = acakSuffixNomor(() => 0);
  assert.equal(acak, "AAAAAAAA");
  assert.equal(acak.length, 8);
  assert.match(acak, /^[A-Z0-9]{8}$/);

  const generated = generateNoPengeluaran("20261219", randDari("X9A0Z1Q2"));
  assert.equal(generated, "EXP-20261219-X9A0Z1Q2");
  assert.ok(isValidNoPengeluaran(generated));
});

test("nomor: retry bila duplikat (generator murni, tanpa DB)", async () => {
  const dipakai = new Set(["EXP-20261219-AAAAAAAA"]);
  let percobaan = 0;

  const hasil = await simpanDenganNomorUnik(
    "20261219",
    async (nomor) => {
      percobaan++;
      if (dipakai.has(nomor)) throw new NomorTabrakError(nomor);
      dipakai.add(nomor);
      return nomor;
    },
    randDari("AAAAAAAABBBBBBBB"),
  );

  assert.equal(hasil, "EXP-20261219-BBBBBBBB");
  assert.equal(percobaan, 2); // percobaan pertama tabrak, kedua baru
  assert.ok(isValidNoPengeluaran(hasil));
});

test("nomor: menyerah setelah 5 percobaan tabrak", async () => {
  let percobaan = 0;
  await assert.rejects(
    simpanDenganNomorUnik(
      "20261219",
      async (nomor) => {
        percobaan++;
        throw new NomorTabrakError(nomor);
      },
      randDari("AAAAAAAA"),
    ),
    (e: unknown) => e instanceof NomorTabrakError,
  );
  assert.equal(percobaan, 5);
});

// ---------------------------------------------------------------------------
// 3. Kartu "Bulan Ini"
// ---------------------------------------------------------------------------

test("bulan ini: hanya transaksi bulan berjalan yang dihitung", () => {
  const items = [
    { tanggal: "2026-12-01", jumlah: 10000 },
    { tanggal: "2026-12-31", jumlah: 20000 },
    { tanggal: "2026-11-30", jumlah: 40000 },
    { tanggal: "2027-01-01", jumlah: 80000 },
    { tanggal: "2026-10-15", jumlah: 160000 },
  ];
  const now = new Date("2026-12-19T10:00:00Z");

  assert.deepEqual(
    filterBulanIni(items, now).map((it) => it.tanggal),
    ["2026-12-01", "2026-12-31"],
  );
  assert.equal(totalBulanIni(items, now), 30000);
  assert.equal(totalBulanIni([], now), 0);
});

test("bulan ini: batas bulan mengikuti WIB (UTC+7)", () => {
  const items = [
    { tanggal: "2026-12-31", jumlah: 10000 },
    { tanggal: "2027-01-01", jumlah: 20000 },
  ];
  // 31 Des 2026 18:00 UTC = 1 Jan 2027 01:00 WIB → bulan berjalan = Januari 2027.
  const now = new Date("2026-12-31T18:00:00Z");
  assert.equal(ymdWib(now), "2027-01-01");
  assert.equal(totalBulanIni(items, now), 20000);
});
