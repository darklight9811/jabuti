import { Button } from "@/shared/ui/button";
import { Panel } from "@/features/settings/ui/panel";
import { useApproveRequest, usePolicy } from "@/features/governance/io/hooks";

/** Deletion requests by sample hash. Approving one excludes the sample from every future job; runs that started before it are listed because their checkpoint may carry it. */
export function Deletions() {
  const gov = usePolicy(),
    approve = useApproveRequest(),
    reqs = gov.data?.requests ?? [],
    flagged = gov.data?.flagged ?? [];
  return (
    <Panel title="Deletion requests" note="Approved requests are excluded from future training. Checkpoints trained earlier on that source are flagged below.">
      {!reqs.length && <p className="text-sm text-muted-foreground">No requests.</p>}
      {reqs.map((r) => (
        <div key={r.id} className="flex items-center gap-3 text-sm">
          <span className="font-mono">
            {r.source}/{r.sampleId}
          </span>
          <span className="text-muted-foreground">{r.reason}</span>
          <span className="ml-auto">{r.status}</span>
          {r.status === "pending" && (
            <Button size="sm" disabled={approve.isPending} onClick={() => approve.mutate({ id: r.id })}>
              Approve
            </Button>
          )}
        </div>
      ))}
      {flagged.map((f) => (
        <p key={f.run} className="text-sm text-amber-600">
          Run {f.run} may have trained on data deleted by {f.requests.join(", ")}.
        </p>
      ))}
    </Panel>
  );
}
