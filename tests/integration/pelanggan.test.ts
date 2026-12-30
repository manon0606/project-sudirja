import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, assert, uid } from "./harness.mjs";

/**
 * Integration test: Pelanggan (CRUD + validasi).
 * Memetakan ke kasus TC-PELANGGAN-* di docs/TEST_CASES.md.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-PELANGGAN-01 create pelanggan minimal (nama saja) — kode otomatis (201)", async () => {
  const r = await api("POST", "/pelanggan", { nama: `Pelanggan ${uid("plg")}` });
  const data = expectOk(r, 201, "create pelanggan minimal");
  assert.match(data.kode, /^CUST-\d+$/, "kode otomatis CUST-xxx");
  assert.equal(data.isActive, true, "default aktif");
  assert.equal(data.telepon, null, "telepon opsional");
});

test("TC-PELANGGAN-02 create pelanggan lengkap (201, semua field tersimpan)", async () => {
  const nama = `Pelanggan Lengkap ${uid("plg")}`;
  const r = await api("POST", "/pelanggan", {
    nama, email: "Lengkap@Contoh.ID", telepon: "081234567890", alamat: "Jl. Melati No. 1", kecamatan: "Sukamaju",
  });
  const data = expectOk(r, 201, "create pelanggan lengkap");
  assert.equal(data.nama, nama);
  assert.equal(data.email, "lengkap@contoh.id", "email dinormalkan lowercase");
  assert.equal(data.telepon, "081234567890");
  assert.equal(data.kecamatan, "Sukamaju");
});

test("TC-PELANGGAN-03 list + search menemukan pelanggan yang dibuat", async () => {
  const nama = `Cari Aku ${uid("plg")}`;
  await api("POST", "/pelanggan", { nama });
  const r = await api("GET", `/pelanggan?search=${encodeURIComponent(nama)}&pageSize=10`);
  const data = expectOk(r, 200, "list pelanggan");
  const items = data.items ?? data;
  assert.ok((items as Array<{ nama: string }>).some((p) => p.nama === nama), "hasil search memuat pelanggan tersebut");
});

test("TC-PELANGGAN-04 detail pelanggan (200) berisi statistik transaksi", async () => {
  const created = expectOk(await api("POST", "/pelanggan", { nama: `Detail ${uid("plg")}` }), 201, "create");
  const r = await api("GET", `/pelanggan/${created.id}`);
  const data = expectOk(r, 200, "detail pelanggan");
  assert.equal(data.id, created.id);
  assert.ok("totalTransaksi" in data, "detail menyertakan totalTransaksi");
});

test("TC-PELANGGAN-05 update nama & nonaktifkan (200, perubahan tersimpan)", async () => {
  const created = expectOk(await api("POST", "/pelanggan", { nama: `Ubah ${uid("plg")}` }), 201, "create");
  const r = await api("PATCH", `/pelanggan/${created.id}`, { nama: "Nama Baru", isActive: false });
  const data = expectOk(r, 200, "update pelanggan");
  assert.equal(data.nama, "Nama Baru");
  assert.equal(data.isActive, false);
});

test("TC-PELANGGAN-06 hapus pelanggan (200) lalu detail 404", async () => {
  const created = expectOk(await api("POST", "/pelanggan", { nama: `Hapus ${uid("plg")}` }), 201, "create");
  const del = await api("DELETE", `/pelanggan/${created.id}`);
  assert.ok([200, 204].includes(del.status), `hapus harus 200/204, dapat ${del.status}`);
  expectFail(await api("GET", `/pelanggan/${created.id}`), 404, "NOT_FOUND", "detail setelah hapus");
});

test("TC-PELANGGAN-07 tanpa sesi ditolak (401)", async () => {
  const { resetSession } = await import("./harness.mjs");
  resetSession();
  expectFail(await api("GET", "/pelanggan"), 401, "UNAUTHORIZED", "list tanpa sesi");
  expectFail(await api("POST", "/pelanggan", { nama: "Tanpa Sesi" }), 401, "UNAUTHORIZED", "create tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-PELANGGAN-08 nama kosong ditolak (422, pesan literal)", async () => {
  const r = await api("POST", "/pelanggan", { nama: "   " });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "nama kosong");
  assert.ok(err.details?.nama?.includes("Nama pelanggan wajib diisi"), `detail nama: ${JSON.stringify(err.details)}`);
});

test("TC-PELANGGAN-09 telepon tidak valid ditolak (422, pesan literal)", async () => {
  const r = await api("POST", "/pelanggan", { nama: "Uji Telepon", telepon: "abc" });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "telepon invalid");
  assert.equal(err.details?.telepon, "Nomor telepon tidak valid.");
});

test("TC-PELANGGAN-10 email tidak valid ditolak (422, pesan literal)", async () => {
  const r = await api("POST", "/pelanggan", { nama: "Uji Email", email: "bukan-email" });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "email invalid");
  assert.equal(err.details?.email, "Format email tidak valid.");
});

test("TC-PELANGGAN-11 pelanggan tidak ada → 404 (GET/PATCH/DELETE)", async () => {
  expectFail(await api("GET", "/pelanggan/99999999"), 404, "NOT_FOUND", "detail id tak ada");
  expectFail(await api("PATCH", "/pelanggan/99999999", { nama: "X" }), 404, "NOT_FOUND", "update id tak ada");
  expectFail(await api("DELETE", "/pelanggan/99999999"), 404, "NOT_FOUND", "hapus id tak ada");
});

test("TC-PELANGGAN-12 bulk create menerima beberapa baris (200/201)", async () => {
  const r = await api("POST", "/pelanggan/bulk", {
    rows: [
      { nama: `Bulk A ${uid("plg")}` },
      { nama: `Bulk B ${uid("plg")}`, telepon: "081200000000" },
    ],
  });
  assert.ok([200, 201].includes(r.status), `bulk harus 200/201, dapat ${r.status} :: ${JSON.stringify(r.json)}`);
});

test("TC-PELANGGAN-13 create paralel 8 pelanggan → semua 201, kode CUST- unik, tanpa 409/500", async () => {
  // Regresi generator kode CUST-: MAX+1 + retry atas tabrakan kode antar
  // request bersamaan (dulu COUNT(*)+1 → bentrok setelah ada penghapusan).
  const hasil = await Promise.all(
    Array.from({ length: 8 }, (_, i) => api("POST", "/pelanggan", { nama: `Pelanggan Paralel ${i} ${uid("par")}` })),
  );
  const kode: string[] = [];
  hasil.forEach((r, i) => {
    assert.equal(r.status, 201, `paralel #${i + 1} harus 201, dapat ${r.status} :: ${JSON.stringify(r.json?.error ?? "")}`);
    assert.match(r.json?.data?.kode ?? "", /^CUST-\d{3,}$/, `paralel #${i + 1} format kode`);
    kode.push(r.json?.data?.kode);
  });
  assert.equal(new Set(kode).size, kode.length, `semua kode unik (dapat ${kode.join(", ")})`);
});
