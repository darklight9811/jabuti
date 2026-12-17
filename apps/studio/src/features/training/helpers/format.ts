/** 8_000_000 -> "8.0 MB", 4_000 -> "4 KB". */
export const fileSize = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
