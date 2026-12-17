import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { useEffect } from "react";
import { api } from "../lib/api";
import { stateQuery } from "../lib/db";
import { Any } from "../lib/schemas";
import { Err, Lbl, Sec, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/governance")({ component: Governance });

const Gov = type({
  policy: { allowedLicenses: "string[]", allowedOrigins: "string[]", pii: "string" }, publicKey: "string",
  requests: type({ id: "string", source: "string", sampleId: "string", reason: "string", status: "string" }).array(), manifests: "string[]",
});
const Man = type({
  valid: "boolean", license: "string", origin: "string", total: "number", root: "string",
  drift: { added: "unknown[]", removed: "unknown[]", modified: "unknown[]" },
  entries: type({ id: "string", sha256: "string", bytes: "number", pii: "number" }).array(),
});
const Built = type({ entries: "number", root: "string" });
const Scan = type({ findings: type({ kind: "string", text: "string" }).array(), redacted: "string" });
const list = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);

function Governance() {
  const gov = useQuery({ queryKey: ["gov"], queryFn: () => api(Gov, "GET", "gov") });
  const state = useQuery(stateQuery());
  const f = useFields({ lic: "", org: "", pii: "redact", source: "", text: "Ligue para (11) 91234-5678 ou escreva a maria@exemplo.com.br, CPF 529.982.247-25", reason: "" });
  const g = gov.data;
  useEffect(() => { if (g) f.set((p) => ({ ...p, lic: g.policy.allowedLicenses.join(", "), org: g.policy.allowedOrigins.join(", "), pii: g.policy.pii })); }, [g?.policy]); // eslint-disable-line react-hooks/exhaustive-deps
  const source = f.v.source || state.data?.workspace.sources[0]?.id || "";
  const save = useAct(Any, "PUT", "gov/policy", [["gov"]]), build = useAct(Built, "POST", "gov/manifest", [["manifest"]]);
  const man = useQuery({ queryKey: ["manifest", source, build.data?.root], queryFn: () => api(Man, "GET", `gov/manifest?source=${source}`), enabled: false });
  const scan = useAct(Scan, "POST", "gov/scan"), req = useAct(Any, "POST", "gov/request", [["gov"]]), approve = useAct(Any, "POST", "gov/request/approve", [["gov"]]);
  const m = man.data;
  return (
    <>
      <Sec title="Data governance" note="Jobs refuse sources outside the allow-list (empty = not configured). PII is redacted at read time, on workers too.">
        <div className="row">
          <Lbl t="allowed licences"><input size={30} placeholder="CC0, CC-BY-4.0" {...f.bind("lic")} /></Lbl>
          <Lbl t="allowed origins"><input size={22} placeholder="gov.br, wikipedia.org" {...f.bind("org")} /></Lbl>
          <Lbl t="PII"><select {...f.bind("pii")}><option>redact</option><option>drop</option><option>off</option></select></Lbl>
          <button onClick={() => save.mutate({ allowedLicenses: list(f.v.lic), allowedOrigins: list(f.v.org), pii: f.v.pii })}>save policy</button><Err m={save} />
        </div>
        <div className="muted">signer {g?.publicKey.slice(0, 12)}…</div>
      </Sec>
      <Sec title="Manifests">
        <div className="row">
          <Lbl t="source"><select {...f.bind("source")} value={source}>{state.data?.workspace.sources.map((s) => <option key={s.id}>{s.id}</option>)}</select></Lbl>
          <button onClick={() => build.mutate({ source }, { onSuccess: () => man.refetch() })}>build + sign</button><button onClick={() => man.refetch()}>inspect</button><Err m={build} /><Err m={man} />
        </div>
        {m && (
          <>
            <div className={m.valid && !(m.drift.added.length + m.drift.removed.length + m.drift.modified.length) ? "" : "err"}>
              {m.valid ? "✓ signature valid" : "✗ SIGNATURE INVALID"} · licence {m.license || "(none)"} · origin {m.origin || "(none)"} · {m.total} samples · drift +{m.drift.added.length} -{m.drift.removed.length} ~{m.drift.modified.length}
            </div>
            <div className="row"><input size={30} placeholder="deletion reason (LGPD request, opt-out...)" {...f.bind("reason")} /></div>
            <table>
              <thead><tr><th>sample</th><th>sha256</th><th>bytes</th><th>PII</th><th /></tr></thead>
              <tbody>{m.entries.map((e) => (
                <tr key={e.id}><td>{e.id}</td><td>{e.sha256.slice(0, 12)}</td><td>{e.bytes}</td><td>{e.pii || ""}</td>
                  <td><button onClick={() => req.mutate({ source, hash: e.sha256, sampleId: e.id, reason: f.v.reason })}>request deletion</button></td></tr>
              ))}</tbody>
            </table>
            <Err m={req} />
          </>
        )}
      </Sec>
      <Sec title="Deletion requests">
        {g?.requests.map((r) => (
          <div className="row" key={r.id}><code>{r.status}</code><span>{r.source} · {r.sampleId} · {r.reason}</span>
            {r.status === "pending" && <button onClick={() => approve.mutate({ id: r.id })}>approve (exclude from training)</button>}</div>
        ))}
        {!g?.requests.length && <div className="muted">none</div>}<Err m={approve} />
      </Sec>
      <Sec title="PII filter">
        <div className="row"><input size={70} {...f.bind("text")} /><button onClick={() => scan.mutate({ text: f.v.text })}>test PII filter</button></div>
        {scan.data && <pre>{scan.data.findings.map((x) => `${x.kind}: ${x.text}`).join("\n")}{"\n→ "}{scan.data.redacted}</pre>}
      </Sec>
    </>
  );
}
