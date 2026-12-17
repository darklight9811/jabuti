import { type } from "arktype";

export const Gov = type({ policy: { allowedLicenses: "string[]", allowedOrigins: "string[]", pii: "string" } });
export const Scan = type({ findings: type({ kind: "string", text: "string" }).array(), redacted: "string" });
