import { expect, test } from "bun:test";
import { buildManifest, checkSource, drift, entryOf, redact, scanText, flaggedRuns, verifyChain, verifyManifest } from "./index.ts";

test("PII: valid CPF/CNPJ/email/phone found, invalid check digits ignored", () => {
  const t = "CPF 529.982.247-25, falso 529.982.247-26, CNPJ 11.222.333/0001-81, a.b@x.com.br, tel (11) 91234-5678";
  expect(scanText(t).map((f) => f.kind)).toEqual(["cpf", "cnpj", "email", "phone"]);
  expect(redact(t)).toBe("CPF [CPF], falso 529.982.247-26, CNPJ [CNPJ], [EMAIL], tel [PHONE]");
});

async function* samples(o: Record<string, string>) {
  for (const [id, raw] of Object.entries(o)) yield { id, raw };
}

test("manifest: tampering and drift are detected", async () => {
  const m = await buildManifest("s", "CC-BY-4.0", "gov.br", samples({ a: "one", b: "two" }));
  expect(verifyManifest(m)).toBe(true);
  expect(verifyManifest({ ...m, entries: [m.entries[0]!] })).toBe(false);
  expect(drift(m, [entryOf("a", "one"), entryOf("b", "TWO"), entryOf("c", "new")])).toEqual({ added: ["c"], removed: [], modified: ["b"] });
});

test("allow-list", () => {
  const p = { allowedLicenses: ["CC0", "CC-BY-4.0"], allowedOrigins: [], pii: "redact" as const };
  expect(checkSource(p, { id: "x", license: "CC0" })).toEqual([]);
  expect(checkSource(p, { id: "x", license: "GPL" })).toHaveLength(1);
  expect(checkSource(p, { id: "x" })).toHaveLength(1);
  expect(checkSource({ ...p, allowedLicenses: [] }, { id: "x" })).toEqual([]);
});

test("issue 17: manifests are hash-chained: each record names the one before it, and rewriting history breaks the chain", async () => {
  const src = async (...t: string[]) =>
    (async function* () {
      for (const [i, x] of t.entries()) yield { id: `s${i}`, raw: x };
    })();
  const a = await buildManifest("wiki", "CC-BY", "pt.wikipedia.org", await src("um", "dois"));
  const b = await buildManifest("wiki", "CC-BY", "pt.wikipedia.org", await src("um", "dois", "tres"), a);
  const c = await buildManifest("wiki", "CC-BY", "pt.wikipedia.org", await src("um", "tres"), b);
  expect(a.prev).toBe("");
  expect(b.prev).toBe(a.id);
  expect(c.prev).toBe(b.id);
  expect(verifyChain([a, b, c])).toBe(true);
  expect(verifyChain([a, c])).toBe(false); // a record removed from the middle
  expect(verifyChain([a, { ...b, license: "proprietary" }, c])).toBe(false); // a record edited
  expect(verifyChain([{ ...a, at: a.at + 1 }, b, c])).toBe(false); // the first one rewritten
  expect(verifyManifest({ ...b, license: "proprietary" })).toBe(false);
});

test("issue 17: an approved deletion flags the runs that started before it and read that source", () => {
  const runs = [
    { run: "old", startedAt: 100, sources: ["wiki", "laws"] },
    { run: "new", startedAt: 300, sources: ["wiki"] },
    { run: "other", startedAt: 100, sources: ["laws"] },
  ];
  const req = (o: object) => ({ id: "r1", source: "wiki", hash: "h", sampleId: "s", reason: "", status: "approved" as const, at: 150, approvedAt: 200, ...o });
  expect(flaggedRuns(runs, [req({})])).toEqual([{ run: "old", requests: ["r1"] }]); // "new" already excluded it, "other" never read wiki
  expect(flaggedRuns(runs, [req({ status: "pending", approvedAt: undefined })])).toEqual([]);
});
