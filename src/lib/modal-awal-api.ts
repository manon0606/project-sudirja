import { apiFetch } from "@/lib/api-client";
import type {
  CreateModalAwalInput,
  ModalAwalDTO,
  ModalAwalListResponse,
} from "@/lib/modal-awal-types";

/** Seluruh entri modal awal + total & jumlah entri (urut tanggal terbaru). */
export function listModalAwal(): Promise<ModalAwalListResponse> {
  return apiFetch("/api/backoffice-sudirja/modal-awal");
}

/** Catat setoran modal baru. */
export function createModalAwal(input: CreateModalAwalInput): Promise<ModalAwalDTO> {
  return apiFetch("/api/backoffice-sudirja/modal-awal", { method: "POST", body: JSON.stringify(input) });
}

/** Hapus satu catatan modal awal (koreksi salah input). */
export function deleteModalAwal(id: number): Promise<{ message: string }> {
  return apiFetch(`/api/backoffice-sudirja/modal-awal/${id}`, { method: "DELETE" });
}
