import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert, uid } from "./harness.mjs";

/**
 * Integration test: Modal Awal (catatan setoran modal toko).
 * Kontrak: src/lib/modal-awal-*.ts + src/app/api/backoffice-sudirja/modal-awal/**.
 *
 * Catatan: list berisi seluruh entri di DB uji (termasuk dari run sebelumnya),
 * jadi asersi urutan/total ditulis sebagai properti (non-increasing, Σ = total),
 * bukan posisi absolut.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";
const PESAN_TANGGAL = "Tanggal modal wajib diisi dan valid.";
const PESAN_JUMLAH = "Jumlah modal harus lebih dari Rp 0.";
const PESAN_KETERANGAN = "Keterangan maksimal 255 karakter.";
const PESAN_ID = "ID modal awal tidak valid.";
const hariIni = new Date().toISOString().slice(0, 10);

let admin: { username: string; fullName: string };

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  admin = await login(ADMIN_USER, ADMIN_PASS);
});

function body(tanggal: unknown, jumlah: unknown, keterangan?: unknown) {
  return { tanggal, jumlah, ...(keterangan !== undefined ? { keterangan } : {}) };
}

test("TC-MODALAWAL-01 create valid tanpa keterangan (201, DTO lengkap)", async () => {
  const r = await api("POST", "/modal-awal", body(hariIni, 500000));
  const data = expectOk(r, 201, "create modal awal");
  assert.equal(typeof data.id, "number");
  assert.equal(data.tanggal, hariIni, "tanggal kembali apa adanya (YYYY-MM-DD)");
  assert.equal(data.jumlah, 500000);
  assert.equal(data.keterangan, null, "keterangan kosong → null");
  assert.equal(data.dicatatOleh, admin.fullName, "pencatat dari sesi admin");
  assert.equal(data.dicatatOlehUsername, admin.username);
  assert.ok(!Number.isNaN(Date.parse(data.createdAt)), "createdAt berupa ISO valid");
});

test("TC-MODALAWAL-02 jumlah 2 desimal + keterangan di-trim (201)", async () => {
  const r = await api("POST", "/modal-awal", body(hariIni, 123456.78, "  Setoran tambahan  "));
  const data = expectOk(r, 201, "create desimal");
  assert.equal(data.jumlah, 123456.78, "2 desimal dipertahankan");
  assert.equal(data.keterangan, "Setoran tambahan", "keterangan di-trim");
});

test("TC-MODALAWAL-03 keterangan tepat 255 karakter diterima (batas atas)", async () => {
  const r = await api("POST", "/modal-awal", body(hariIni, 1000, "k".repeat(255)));
  const data = expectOk(r, 201, "keterangan 255 karakter");
  assert.equal(data.keterangan.length, 255);
});

test("TC-MODALAWAL-04 keterangan hanya spasi → disimpan null (201)", async () => {
  const r = await api("POST", "/modal-awal", body(hariIni, 2000, "   "));
  const data = expectOk(r, 201, "keterangan spasi");
  assert.equal(data.keterangan, null);
});

test("TC-MODALAWAL-05 jumlah berupa string numerik diterima (variasi sah)", async () => {
  const r = await api("POST", "/modal-awal", body(hariIni, "2500.5"));
  const data = expectOk(r, 201, "jumlah string numerik");
  assert.equal(data.jumlah, 2500.5);
});

test("TC-MODALAWAL-06 list lengkap: items urut tanggal desc, jumlahEntri & total konsisten", async () => {
  const r = await api("GET", "/modal-awal");
  const data = expectOk(r, 200, "list modal awal");
  assert.ok(Array.isArray(data.items), "items berupa array");
  assert.equal(data.jumlahEntri, data.items.length, "jumlahEntri = panjang items");
  assert.equal(typeof data.totalModalAwal, "number", "totalModalAwal number");
  // Urut tanggal terbaru lebih dulu (non-increasing).
  for (let i = 1; i < data.items.length; i++) {
    assert.ok(
      data.items[i - 1].tanggal >= data.items[i].tanggal,
      `urutan tanggal desc di posisi ${i}: ${data.items[i - 1].tanggal} >= ${data.items[i].tanggal}`,
    );
  }
  // totalModalAwal = Σ jumlah seluruh entri.
  const sum = data.items.reduce((t: number, it: { jumlah: number }) => t + it.jumlah, 0);
  assert.ok(Math.abs(data.totalModalAwal - sum) < 0.01, `totalModalAwal ${data.totalModalAwal} ≈ Σ ${sum}`);
});

test("TC-MODALAWAL-07 entri baru masuk list dan total bertambah sesuai jumlah", async () => {
  const sebelum = expectOk(await api("GET", "/modal-awal"), 200, "list sebelum");
  const jumlahBaru = 7777.25;
  const dibuat = expectOk(await api("POST", "/modal-awal", body(hariIni, jumlahBaru, `uji total ${uid("ma")}`)), 201, "create untuk delta");
  const sesudah = expectOk(await api("GET", "/modal-awal"), 200, "list sesudah");
  assert.ok(sesudah.items.some((it: { id: number }) => it.id === dibuat.id), "entri baru ada di list");
  assert.equal(sesudah.jumlahEntri, sebelum.jumlahEntri + 1, "jumlahEntri bertambah 1");
  assert.ok(
    Math.abs(sesudah.totalModalAwal - sebelum.totalModalAwal - jumlahBaru) < 0.01,
    "total bertambah tepat sejumlah entri baru",
  );
});

test("TC-MODALAWAL-08 beberapa tanggal berbeda → urutan list mengikuti tanggal desc", async () => {
  const tag = uid("urut");
  const tgl = ["2026-12-18", "2026-12-20", "2026-12-19"];
  const ids: number[] = [];
  for (let i = 0; i < tgl.length; i++) {
    const d = expectOk(await api("POST", "/modal-awal", body(tgl[i], 100 + i, `${tag}-${i}`)), 201, `create urut ${i}`);
    ids.push(d.id);
  }
  const list = expectOk(await api("GET", "/modal-awal"), 200, "list urutan");
  const posisi = ids.map((id) => list.items.findIndex((it: { id: number }) => it.id === id));
  assert.ok(posisi.every((p: number) => p >= 0), "ketiga entri uji ada di list");
  // ids[0] tanggal 18 (paling lama) → posisi paling belakang di antara ketiganya.
  assert.ok(posisi[1] < posisi[2] && posisi[2] < posisi[0], `posisi urut ${JSON.stringify(posisi)} harus (20) < (19) < (18)`);
});

test("TC-MODALAWAL-09 delete sukses (200) → list berkurang & id hilang", async () => {
  const dibuat = expectOk(await api("POST", "/modal-awal", body(hariIni, 3000, `hapus ${uid("del")}`)), 201, "create untuk delete");
  const sebelum = expectOk(await api("GET", "/modal-awal"), 200, "list sebelum delete");
  const hapus = await api("DELETE", `/modal-awal/${dibuat.id}`);
  const data = expectOk(hapus, 200, "delete modal awal");
  assert.match(String(data.message ?? ""), /berhasil dihapus/i, "pesan hapus sukses");
  const sesudah = expectOk(await api("GET", "/modal-awal"), 200, "list sesudah delete");
  assert.equal(sesudah.jumlahEntri, sebelum.jumlahEntri - 1, "jumlahEntri berkurang 1");
  assert.ok(!sesudah.items.some((it: { id: number }) => it.id === dibuat.id), "id yang dihapus tidak ada lagi");
});

test("TC-MODALAWAL-10 tanpa sesi: GET/POST/DELETE ditolak (401 UNAUTHORIZED)", async () => {
  resetSession();
  expectFail(await api("GET", "/modal-awal"), 401, "UNAUTHORIZED", "GET tanpa sesi");
  expectFail(await api("POST", "/modal-awal", body(hariIni, 1000)), 401, "UNAUTHORIZED", "POST tanpa sesi");
  expectFail(await api("DELETE", "/modal-awal/1"), 401, "UNAUTHORIZED", "DELETE tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-MODALAWAL-11 tanggal format salah/kosong ditolak (422, pesan literal)", async () => {
  for (const tanggal of ["31-12-2026", "", undefined, "2026/12/26"]) {
    const r = await api("POST", "/modal-awal", body(tanggal, 1000));
    const err = expectFail(r, 422, "VALIDATION_ERROR", `tanggal ${tanggal}`);
    assert.equal(err.message, PESAN_TANGGAL);
  }
});

test("TC-MODALAWAL-12 tanggal kalender tidak ada ditolak (422, pesan literal)", async () => {
  for (const tanggal of ["2026-02-30", "2026-13-01", "2026-00-10"]) {
    const r = await api("POST", "/modal-awal", body(tanggal, 1000));
    const err = expectFail(r, 422, "VALIDATION_ERROR", `tanggal ${tanggal}`);
    assert.equal(err.message, PESAN_TANGGAL);
  }
});

test("TC-MODALAWAL-13 jumlah 0 / negatif / non-angka ditolak (422, pesan literal)", async () => {
  for (const jumlah of [0, -500, "abc", null]) {
    const r = await api("POST", "/modal-awal", body(hariIni, jumlah));
    const err = expectFail(r, 422, "VALIDATION_ERROR", `jumlah ${jumlah}`);
    assert.equal(err.message, PESAN_JUMLAH);
  }
});

test("TC-MODALAWAL-14 keterangan > 255 karakter ditolak (422, pesan literal)", async () => {
  const r = await api("POST", "/modal-awal", body(hariIni, 1000, "m".repeat(256)));
  const err = expectFail(r, 422, "VALIDATION_ERROR", "keterangan 256 karakter");
  assert.equal(err.message, PESAN_KETERANGAN);
});

test("TC-MODALAWAL-15 delete id tak ada → 404 NOT_FOUND (pesan literal)", async () => {
  const r = await api("DELETE", "/modal-awal/99999999");
  const err = expectFail(r, 404, "NOT_FOUND", "delete id tak ada");
  assert.equal(err.message, "Catatan modal awal tidak ditemukan.");
});

test("TC-MODALAWAL-16 delete id bukan angka / ≤ 0 → 422 (pesan literal)", async () => {
  for (const id of ["abc", "0", "-3"]) {
    const r = await api("DELETE", `/modal-awal/${id}`);
    const err = expectFail(r, 422, "VALIDATION_ERROR", `delete id ${id}`);
    assert.equal(err.message, PESAN_ID);
  }
});

test("TC-MODALAWAL-17 body bukan JSON ditolak (400 VALIDATION_ERROR)", async () => {
  const { getBaseUrl, getSessionCookie } = await import("./harness.mjs");
  const res = await fetch(`${getBaseUrl().replace(/\/$/, "")}/api/backoffice-sudirja/modal-awal`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: getSessionCookie() },
    body: "{bukan json",
  });
  assert.equal(res.status, 400, "body bukan JSON harus 400");
  const json = await res.json();
  assert.equal(json.error?.code, "VALIDATION_ERROR");
  assert.equal(json.error?.message, "Body request bukan JSON yang valid.");
});
