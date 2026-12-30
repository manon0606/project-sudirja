import { apiFetch } from "@/lib/api-client";
import { fmtWib } from "@/lib/date-utils";
import type { CreateTarikTunaiInput, TarikTunaiDTO, TarikTunaiListResponse } from "@/lib/tarik-tunai-types";

/** Seluruh catatan tarik tunai (urut tanggal transaksi terbaru). */
export function listTarikTunai(): Promise<TarikTunaiListResponse> {
  return apiFetch("/api/backoffice-sudirja/tarik-tunai");
}

export function createTarikTunai(input: CreateTarikTunaiInput): Promise<TarikTunaiDTO> {
  return apiFetch("/api/backoffice-sudirja/tarik-tunai", { method: "POST", body: JSON.stringify(input) });
}

/** Escape satu sel CSV (semua sel dikutip, tanda kutip digandakan). */
function esc(value: unknown): string {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

/**
 * Unduh seluruh data tarik tunai sebagai CSV (kolom persis desain, BOM `\uFEFF`
 * agar Excel membaca UTF-8). Nama file `tarik-tunai-<yyyyMMdd-HHmm>.csv`.
 */
export function downloadTarikTunaiCsv(items: TarikTunaiDTO[]): void {
  const headers = [
    "ID Penarikan",
    "Tanggal",
    "Waktu",
    "Kategori",
    "Sumber Kas",
    "Referensi",
    "Total",
    "Jumlah Rincian",
    "Rincian Nominal",
    "Keterangan",
    "Nama Penginput",
    "Username Penginput",
    "Dicatat Pada",
  ];
  const rows = items.map((t) =>
    [
      t.noTarik,
      fmtWib(t.tanggal, "dd/MM/yyyy"),
      fmtWib(t.tanggal, "HH:mm"),
      t.kategori,
      t.sumberKas,
      t.referensi ?? "",
      t.total,
      t.details.length,
      t.details.map((d) => `${d.keterangan}: ${d.jumlah}`).join(" | "),
      t.keterangan,
      t.dicatatOleh,
      t.dicatatOlehUsername,
      fmtWib(t.createdAt, "dd/MM/yyyy HH:mm"),
    ]
      .map(esc)
      .join(","),
  );
  const csv = [headers.map(esc).join(","), ...rows].join("\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `tarik-tunai-${fmtWib(new Date(), "yyyyMMdd-HHmm")}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
