import { Markdown as Render } from "@tanstack/markdown/react";
import { streamingMarkdownExtension } from "@tanstack/markdown/extensions/streaming";
import type { ComponentProps } from "react";

// The library builds its own elements, so the studio's translation never touches what a person or a model wrote.
// Raw HTML stays text and `javascript:` links are dropped: its defaults.
const components = { a: (p: ComponentProps<"a">) => <a {...p} translate="no" target="_blank" rel="noreferrer" /> };
const extensions = [streamingMarkdownExtension()]; // a reply is drawn while it is still being written

const STYLE =
  "space-y-1.5 break-words [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-2 [&_blockquote]:opacity-80 [&_code]:rounded [&_code]:bg-black/15 [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em] [&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-black/20 [&_pre]:p-2 [&_pre]:text-xs [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:block [&_table]:overflow-x-auto [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2 [&_ul]:list-disc [&_ul]:pl-5";

export const Markdown = ({ text }: { text: string }) => (
  <div className={STYLE}>
    <Render components={components} extensions={extensions} frontmatter={false} headingIds={false}>
      {text}
    </Render>
  </div>
);
