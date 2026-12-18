import { type } from "arktype";

export const Gov = type({
  policy: { allowedLicenses: "string[]", allowedOrigins: "string[]", pii: "string" },
  "requests?": type({ id: "string", source: "string", sampleId: "string", reason: "string", status: "string" }).array(),
  "flagged?": type({ run: "string", requests: "string[]" }).array(),
});
export const Scan = type({ findings: type({ kind: "string", text: "string" }).array(), redacted: "string" });
