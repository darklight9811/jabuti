export const pct = (v: number | null | undefined, d = 1) => (v == null ? "-" : (v * 100).toFixed(d) + "%");
export const mb = (n: number) => (n > 1e6 ? (n / 1e6).toFixed(1) + " MB" : (n / 1e3).toFixed(0) + " KB");
