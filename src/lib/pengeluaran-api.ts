import { apiFetch } from "@/lib/api-client";
import type {
  CreatePengeluaranInput,
  PengeluaranDTO,
  PengeluaranListResponse,
} from "@/lib/pengeluaran-types";

/** List lengkap pengeluaran (tanpa pagination — persis desain). */
export function listPengeluaran(): Promise<PengeluaranListResponse> {
  return apiFetch("/api/backoffice-sudirja/pengeluaran");
}

/** Create pengeluaran (create + read only — tanpa edit/hapus). */
export function createPengeluaran(input: CreatePengeluaranInput): Promise<PengeluaranDTO> {
  return apiFetch("/api/backoffice-sudirja/pengeluaran", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
