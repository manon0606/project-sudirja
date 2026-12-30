import { test } from "node:test";
import assert from "node:assert/strict";

import { validateRoleCreate } from "@/lib/user-service";

/**
 * Unit test validasi murni role — mengunci perbaikan urutan validasi:
 * regex diuji pada nilai mentah SEBELUM normalisasi huruf kecil.
 */

test("validateRoleCreate: kode huruf besar ditolak (422 sesuai kontrak)", () => {
  for (const name of ["AB", "RoleBaru", "KasirBaru", "A"]) {
    const hasil = validateRoleCreate({ name, label: "Label", permissions: [] });
    assert.equal(hasil.ok, false, `name=${name} harus ditolak`);
    assert.equal(hasil.details?.name, "Kode role huruf kecil, angka, _ atau - (2-50).");
  }
});

test("validateRoleCreate: kode huruf kecil sah diterima (name dinormalisasi)", () => {
  const hasil = validateRoleCreate({ name: "  baru1  ", label: "  Role Baru  ", permissions: ["stok"] });
  assert.equal(hasil.ok, true);
  assert.equal(hasil.data?.name, "baru1");
  assert.equal(hasil.data?.label, "Role Baru");
  assert.deepEqual(hasil.data?.permissions, ["stok"]);
});

test("validateRoleCreate: karakter tidak sah ditolak dengan pesan literal", () => {
  for (const name of ["Role X", "1role", "", "x"]) {
    const hasil = validateRoleCreate({ name, label: "Label", permissions: [] });
    assert.equal(hasil.ok, false, `name=${JSON.stringify(name)} harus ditolak`);
    assert.equal(hasil.details?.name, "Kode role huruf kecil, angka, _ atau - (2-50).");
  }
});

test("validateRoleCreate: kode role sistem ditolak", () => {
  const hasil = validateRoleCreate({ name: "kasir", label: "Kasir Palsu", permissions: [] });
  assert.equal(hasil.ok, false);
  assert.equal(hasil.details?.name, "Kode role sudah dipakai sistem.");
});

test("validateRoleCreate: label kosong / terlalu panjang ditolak", () => {
  const kosong = validateRoleCreate({ name: "baru2", label: "", permissions: [] });
  assert.equal(kosong.ok, false);
  assert.equal(kosong.details?.label, "Label role wajib diisi.");
  const panjang = validateRoleCreate({ name: "baru3", label: "L".repeat(101), permissions: [] });
  assert.equal(panjang.ok, false);
  assert.equal(panjang.details?.label, "Label role wajib diisi.");
});
