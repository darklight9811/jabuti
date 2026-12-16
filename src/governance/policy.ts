export interface Policy { allowedLicenses: string[]; allowedOrigins: string[]; pii: "off" | "redact" | "drop" }
export const defaultPolicy: Policy = { allowedLicenses: [], allowedOrigins: [], pii: "redact" };

export interface DeletionRequest { id: string; source: string; hash: string; sampleId: string; reason: string; status: "pending" | "approved"; at: number }

/** Source allow-list. Empty lists mean "not configured yet" and allow everything; a source with no licence is refused once licences are listed. */
export const checkSource = (p: Policy, s: { id: string; license?: string; origin?: string }) => {
  const why: string[] = [];
  if (p.allowedLicenses.length && !(s.license && p.allowedLicenses.includes(s.license))) why.push(`licence ${s.license ?? "(none)"} not in allow-list`);
  if (p.allowedOrigins.length && !(s.origin && p.allowedOrigins.includes(s.origin))) why.push(`origin ${s.origin ?? "(none)"} not in allow-list`);
  return why;
};
