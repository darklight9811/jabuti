import { expect, test } from "bun:test";
import { buildManifest, checkSource, drift, entryOf, newIdentity, redact, scanText, verifyManifest } from "./index.ts";

test("PII: valid CPF/CNPJ/email/phone found, invalid check digits ignored", () => {
  const t = "CPF 529.982.247-25, falso 529.982.247-26, CNPJ 11.222.333/0001-81, a.b@x.com.br, tel (11) 91234-5678";
  expect(scanText(t).map((f) => f.kind)).toEqual(["cpf", "cnpj", "email", "phone"]);
  expect(redact(t)).toBe("CPF [CPF], falso 529.982.247-26, CNPJ [CNPJ], [EMAIL], tel [PHONE]");
});

async function* samples(o: Record<string, string>) { for (const [id, raw] of Object.entries(o)) yield { id, raw }; }

test("manifest: signature verifies, tampering and drift are detected", async () => {
  const id = await newIdentity(), m = await buildManifest(id, "s", "CC-BY-4.0", "gov.br", samples({ a: "one", b: "two" }));
  expect(await verifyManifest(m)).toBe(true);
  expect(await verifyManifest({ ...m, license: "proprietary" })).toBe(false);
  expect(await verifyManifest({ ...m, entries: [m.entries[0]!] })).toBe(false);
  expect(drift(m, [entryOf("a", "one"), entryOf("b", "TWO"), entryOf("c", "new")])).toEqual({ added: ["c"], removed: [], modified: ["b"] });
});

test("allow-list", () => {
  const p = { allowedLicenses: ["CC0", "CC-BY-4.0"], allowedOrigins: [], pii: "redact" as const };
  expect(checkSource(p, { id: "x", license: "CC0" })).toEqual([]);
  expect(checkSource(p, { id: "x", license: "GPL" })).toHaveLength(1);
  expect(checkSource(p, { id: "x" })).toHaveLength(1);
  expect(checkSource({ ...p, allowedLicenses: [] }, { id: "x" })).toEqual([]);
});
