import type { CSSProperties } from "react";
import { highlight } from "sugar-high";

const colors = {
  "--sh-keyword": "#ff7ab2",
  "--sh-string": "#8fe388",
  "--sh-class": "#e6b35a",
  "--sh-property": "#7cc7ff",
  "--sh-entity": "#4fd6c9",
  "--sh-jsxliterals": "#b39dff",
  "--sh-identifier": "var(--foreground)",
  "--sh-sign": "var(--muted-foreground)",
  "--sh-comment": "#6b8299",
} as CSSProperties;

/** A textarea with its text coloured: the colours are drawn under a see-through textarea. Both share one grid cell, font and wrapping, so the box grows with the code and nothing has to scroll in step. */
export function CodeEditor({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const layer = "col-start-1 row-start-1 min-w-0 px-3 py-2 font-mono text-sm break-words whitespace-pre-wrap [tab-size:2]";
  return (
    <div className="grid min-h-52 rounded-md border border-input shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50" style={colors}>
      {/* highlight() escapes the code; the space keeps a last empty line as tall as in the textarea */}
      <div aria-hidden translate="no" className={layer} dangerouslySetInnerHTML={{ __html: `${highlight(value)} ` }} />
      <textarea
        aria-label={label}
        spellCheck={false}
        className={`${layer} resize-none overflow-hidden bg-transparent text-transparent caret-foreground outline-none`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
