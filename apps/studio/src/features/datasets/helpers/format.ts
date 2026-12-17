import { mb } from "@/shared/lib/format";

/** Bytes of one file or entry. */
export const entrySize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
/** Bytes of a whole dataset. */
export const datasetSize = (n: number) => (n < 1024 ? `${n} B` : mb(n));
export const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB`);
/** A local dataset name proposed from a Hugging Face id. */
export const hfLocalName = (id: string) => id.split("/").pop()!.toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 60);
