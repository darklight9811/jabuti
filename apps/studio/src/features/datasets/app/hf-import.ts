import type { HfHit, HfSplit } from "../domain/schemas";
import { gb } from "../helpers/format";

/** The body of a Hugging Face import, and the question to ask first when it would copy a lot (null when it is safe to go). */
export const hfImportRequest = (pick: HfHit, sp: HfSplit, f: { name: string; column: string; rows: number; stream: boolean }) => {
  const rows = !f.stream && f.rows > 0 ? Math.floor(f.rows) : 0;
  return {
    body: { name: f.name.trim(), dataset: pick.id, config: sp.config, split: sp.split, column: f.column.trim(), maxRows: rows || undefined, license: pick.license, stream: f.stream || undefined },
    confirm:
      !f.stream && !rows && sp.bytes > 5e8
        ? `Copy ALL of ${pick.id} (${sp.config}/${sp.split})? Its files total ${gb(sp.bytes)}, and the text is stored on the model server's disk. You can cancel while it runs.`
        : null,
  };
};
