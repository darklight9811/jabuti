import { type } from "arktype";
import { CopyButton } from "@/shared/components/copy-button";
import { palette } from "@/shared/components/charts";
import { Tokenized } from "@/features/tokenizers/domain/schemas";
import { toChips, showWhitespace } from "@/features/tokenizers/helpers/pieces";

/** The text as the tokens that make it up: each chip shows the characters one token covers, its id underneath. */
export function Pieces({ data }: { data: typeof Tokenized.infer }) {
  const chips = toChips(data.ids, data.pieces);
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">
          {data.count} tokens{data.count > data.ids.length && ` (first ${data.ids.length} shown)`}. A dot is a space. Click a chip to copy its ids.
        </span>
        <span className="flex">
          <CopyButton text={data.ids.join(" ")} label="Copy ids" />
          <CopyButton text={JSON.stringify(data.ids)} label="Copy as JSON" />
        </span>
      </div>
      <div className="flex max-h-60 flex-wrap gap-1 overflow-auto rounded-md border bg-background/40 p-2">
        {chips.map((c, i) => (
          <button
            type="button"
            key={i}
            onClick={() => navigator.clipboard.writeText(c.ids.join(" "))}
            title={`token id${c.ids.length > 1 ? "s" : ""} ${c.ids.join(" ")} (click to copy)`}
            className="flex cursor-copy flex-col items-center rounded px-1.5 py-0.5 text-black"
            style={{ background: palette[i % 5] }}
          >
            <span className="font-mono text-sm leading-tight whitespace-pre">{showWhitespace(c.text)}</span>
            <span className="text-[10px] leading-tight opacity-70">{c.ids.join("+")}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
