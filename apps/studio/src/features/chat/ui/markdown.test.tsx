import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "./markdown";

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

test("markdown in a message is formatted, and HTML or script links cannot run", () => {
  const out = html("## Title\n\n**bold** `x`\n- one\n\n```js\nx < 1\n```");
  for (const tag of ["<h2", "<strong>bold</strong>", "<code>x</code>", "<li>", "<pre"]) expect(out).toContain(tag);
  const bad = html("<img src=x onerror=alert(1)> [x](javascript:alert(1))");
  expect(bad).not.toContain("<img");
  expect(bad).not.toContain('href="javascript');
  expect(html("[a](https://a.org)")).toContain('target="_blank"');
});
