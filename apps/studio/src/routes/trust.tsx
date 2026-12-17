import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { api } from "../lib/api";
import { DataTable, Err, Sec, useAct } from "../lib/ui";

export const Route = createFileRoute("/trust")({ component: Trust });

const T = type({
  live: "boolean", "aggregator?": "string", "replicas?": "number",
  "workers?": { "[string]": { accepted: "number", rejected: "number", score: "number", "last?": "string | null" } },
  "privacy?": type({ clip: "number", "noise?": "number", epsilon: "number", rounds: "number", delta: "number", "maxEpsilon?": "number" }).or("null"),
  "ledger?": type({ publicKey: "string", entries: "number", tail: type({ seq: "number", step: "number", hash: "string", rejected: "unknown[]" }).array(), verify: { ok: "boolean", "badAt?": "number", "reason?": "string" } }).or("null"),
});
const Quality = type({ ok: "boolean", name: "string", value: "number", tol: "number" }).array();
const Verify = type({ ok: "boolean", "badAt?": "number", "reason?": "string" });

function Trust() {
  const { data: t } = useQuery({ queryKey: ["trust"], queryFn: () => api(T, "GET", "trust"), refetchInterval: 2000 });
  const verify = useAct(Verify, "POST", "ledger/verify"), qual = useAct(Quality, "GET", "quality");
  const upload = async (file: File | undefined) => { if (file) verify.mutate(JSON.parse(await file.text())); };
  const L = t?.ledger, p = t?.privacy;
  return (
    <>
    <Sec title="Trust & ledger" note="Live run: who was used or thrown out each round (NaN, replica mismatch, outliers), reputation, and the signed hash-chained ledger of every update. Anyone with the public key can verify a downloaded ledger.">
      {!t?.live ? <div className="muted">no live run.</div> : (
        <>
          <div className="muted">
            defence {t.aggregator} · replicas {t.replicas}
            {p && ` · privacy: clip ${p.clip}${p.noise ? ` · noise z=${p.noise} · ε=${p.epsilon.toFixed(2)} after ${p.rounds} rounds (δ=${p.delta})${p.maxEpsilon ? ` · budget ${p.maxEpsilon}` : ""}` : ""}`}
          </div>
          <DataTable rows={Object.entries(t.workers ?? {}).map(([w, x]) => ({ worker: w, used: x.accepted, rejected: x.rejected, reputation: `${(x.score * 100).toFixed(0)}%`, last: x.last ?? "" }))} cols={[["worker", "worker"], ["used", "used"], ["rejected", "rejected"], ["reputation", "reputation"], ["last", "last reason"]]} />
          {L && (
            <div className="muted">
              ledger {L.entries} entries · signer {L.publicKey.slice(0, 12)}… · {L.verify.ok ? "✓ chain verifies" : `✗ broken at ${L.verify.badAt}: ${L.verify.reason}`}
              <div>latest: {L.tail.slice(0, 5).map((e) => `#${e.seq} step ${e.step} ${e.hash.slice(0, 8)}${e.rejected.length ? ` (${e.rejected.length} rejected)` : ""}`).join(" · ")}</div>
            </div>
          )}
        </>
      )}
      <div className="row">
        <a href="/api/ledger" download>download ledger</a>
        <label>verify a ledger file… <input type="file" accept="application/json" onChange={(e) => upload(e.target.files?.[0])} /></label><Err m={verify} />
        {verify.data && <span className={verify.data.ok ? "" : "err"}>{verify.data.ok ? "✓ verified" : `✗ broken at entry ${verify.data.badAt}: ${verify.data.reason}`}</span>}
      </div>
    </Sec>
      <Sec title="Quality checks" note="Forward logits, loss and gradients against an independent float64 implementation and finite differences, a pinned 50-step loss curve, and numerical stability on extreme inputs.">
        <div className="row"><button disabled={qual.isPending} onClick={() => qual.mutate(undefined)}>run checks</button><Err m={qual} /></div>
        {qual.data && <DataTable rows={qual.data.map((c) => ({ ok: c.ok ? "✓" : "✗", name: c.name, v: `${c.value.toExponential(2)} ≤ ${c.tol}` }))} cols={[["ok", ""], ["name", "check"], ["v", "value"]]} />}
      </Sec>
    </>
  );
}
