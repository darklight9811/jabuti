export interface Policy {
  allowedLicenses: string[];
  allowedOrigins: string[];
  pii: "off" | "redact" | "drop";
}
export const defaultPolicy: Policy = { allowedLicenses: [], allowedOrigins: [], pii: "redact" };

export interface DeletionRequest {
  id: string;
  source: string;
  hash: string;
  sampleId: string;
  reason: string;
  status: "pending" | "approved";
  at: number;
  approvedAt?: number;
}

/** Source allow-list. Empty lists mean "not configured yet" and allow everything; a source with no licence is refused once licences are listed. */
export const checkSource = (p: Policy, s: { id: string; license?: string; origin?: string }) => {
  const why: string[] = [];
  if (p.allowedLicenses.length && !(s.license && p.allowedLicenses.includes(s.license))) why.push(`licence ${s.license ?? "(none)"} not in allow-list`);
  if (p.allowedOrigins.length && !(s.origin && p.allowedOrigins.includes(s.origin))) why.push(`origin ${s.origin ?? "(none)"} not in allow-list`);
  return why;
};

/** What a training run read: written when the run finishes, so a later deletion request can find the runs that may have seen the sample. */
export interface Lineage {
  run: string;
  startedAt: number;
  sources: string[];
}

/** Runs that started before an approved request for one of their sources: the sample was not excluded then, so the checkpoint may carry it (conservative: it does not check the sample was really in the source). */
export const flaggedRuns = (runs: Lineage[], reqs: DeletionRequest[]) =>
  runs
    .map((r) => ({ run: r.run, requests: reqs.filter((q) => q.status === "approved" && r.sources.includes(q.source) && r.startedAt < (q.approvedAt ?? 0)).map((q) => q.id) }))
    .filter((x) => x.requests.length);
