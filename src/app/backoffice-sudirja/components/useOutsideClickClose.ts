import { useEffect } from "react";

// Tutup panel/popover saat klik di luar (di luar panel & pemicunya).
// Kalender DatePicker di-portal ke <body> dan menghentikan propagasi
// mousedown-nya sendiri, jadi interaksi dengannya tidak ikut menutup panel.
export function useOutsideClickClose(
  ref: { current: HTMLElement | null },
  onOutside: () => void,
  extraRef?: { current: HTMLElement | null },
) {
  useEffect(() => {
    const handleDown = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (t && typeof t.closest === "function" && t.closest('body > [style*="z-index: 99999"]')) return;
      if (t && (ref.current?.contains(t) || extraRef?.current?.contains(t))) return;
      onOutside();
    };
    document.addEventListener("mousedown", handleDown);
    return () => document.removeEventListener("mousedown", handleDown);
  }, [ref, extraRef, onOutside]);
}
