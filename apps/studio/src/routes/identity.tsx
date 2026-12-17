import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { api } from "../lib/api";
import { Any } from "../lib/schemas";
import { DataTable, Err, Json, Lbl, Sec, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/identity")({ component: Identity });

const Auth = type({
  enabled: "boolean", me: type({ id: "string", role: "string" }).or("null"),
  nodes: type({ id: "string", role: "string", "sponsor?": "string | null", "parent?": "string | null", "revoked?": "boolean", "frozen?": "boolean" }).array(),
  verify: type({ ok: "boolean", "badAt?": "number", "reason?": "string" }).or("null"),
});
const Proposals = type({ k: "number", roots: "string[]", proposals: type({ id: "string", action: "string", status: "string" }).array() });
const Release = type({ items: type({ ref: "string", stage: "string" }).array() });
const Home = type({ capacity: { total: "number", remaining: "number", inputs: "unknown" }, invitees: type({ node: "string", health: "string" }).array(), commitment: { en: "string", pt: "string" } });
const Commit = type({ en: "string", pt: "string" });
const Onb = type({ mode: "string", role: "string", relayNeeded: "boolean", monthlyGB: "number", texts: "Record<string, string[]>" });
const Steps = type({ step: "string", text: "string" }).array();

const SP = {
  en: { cap: "You can invite", more: "more this week", why: "Why this number", h: { probation: "on probation", active: "active", flagged: "needs attention", sanctioned: "sanctioned", released: "released" } },
  pt: { cap: "Você pode convidar", more: "a mais esta semana", why: "Por que este número", h: { probation: "em teste", active: "ativo", flagged: "precisa de atenção", sanctioned: "sancionado", released: "liberado" } },
} as const;

function Identity() {
  const auth = useQuery({ queryKey: ["auth"], queryFn: () => api(Auth, "GET", "auth") });
  const a = auth.data, on = !!a?.enabled;
  return (
    <>
      <Sec title="Identity" note="Start the server with auth enabled to require signed identities. Nodes are Ed25519 keys; join by invite; revocation and the audit log are enforced server-side.">
        {auth.error && <div className="err">{auth.error.message}</div>}
        {a && !on && <div className="muted">auth is off on this server.</div>}
        {on && <Nodes a={a} />}
      </Sec>
      {on && <><Quorum /><ReleasePipeline /></>}
      <Sponsorship />
      <Onboarding />
    </>
  );
}

function Nodes({ a }: { a: typeof Auth.infer }) {
  const revoke = useAct(Any, "POST", "auth/revoke", [["auth"]]), invite = useAct(type({ token: "string" }), "POST", "auth/invite", [["auth"]]);
  const f = useFields({ role: "receiver", uses: "1" });
  return (
    <>
      <div className="muted">you: {a.me ? `${a.me.id.slice(0, 12)} (${a.me.role})` : "-"} · audit chain {a.verify?.ok ? "intact" : `BROKEN at ${a.verify?.badAt}: ${a.verify?.reason}`}</div>
      <table>
        <thead><tr><th>node</th><th>role</th><th>sponsor</th><th>parent</th><th>status</th><th /></tr></thead>
        <tbody>{a.nodes.map((n) => (
          <tr key={n.id}>
            <td>{n.id.slice(0, 12)}</td><td>{n.role}</td><td>{(n.sponsor ?? "-").slice(0, 12)}</td><td>{(n.parent ?? "-").slice(0, 12)}</td>
            <td className={n.revoked ? "err" : ""}>{n.revoked ? "revoked" : n.frozen ? "frozen (parent revoked)" : "active"}</td>
            <td>{!n.revoked && <button onClick={() => revoke.mutate({ node: n.id })}>revoke</button>}</td>
          </tr>
        ))}</tbody>
      </table>
      <Err m={revoke} />
      <div className="row">
        <Lbl t="role"><select {...f.bind("role")}><option>receiver</option><option>contributor</option><option>root</option></select></Lbl>
        <Lbl t="uses"><input size={2} {...f.bind("uses")} /></Lbl>
        <button onClick={() => invite.mutate({ role: f.v.role, uses: f.num("uses") })}>create invite</button><Err m={invite} />
      </div>
      {invite.data && <pre>bun packages/server/src/cli.ts join --url {"<this server>"} --key {"<your key file>"} --invite {invite.data.token}</pre>}
    </>
  );
}

function Quorum() {
  const q = useQuery({ queryKey: ["proposals"], queryFn: () => api(Proposals, "GET", "auth/proposals") });
  const vote = useAct(Any, "POST", "auth/vote", [["proposals"]]);
  return (
    <Sec title="Quorum" note={q.data && `${q.data.k} of ${q.data.roots.length} roots must approve critical actions (checkpoint publish, policy, root set)`}>
      {q.data?.proposals.filter((p) => p.status === "pending").map((p) => (
        <div className="row" key={p.id}><b>{p.action}</b><code>{p.id.slice(0, 8)}</code>
          <button onClick={() => vote.mutate({ id: p.id, approve: true })}>approve</button><button onClick={() => vote.mutate({ id: p.id, approve: false })}>reject</button></div>
      ))}
      <Err m={vote} />
    </Sec>
  );
}

function ReleasePipeline() {
  const rel = useQuery({ queryKey: ["release"], queryFn: () => api(Release, "GET", "release") });
  const adv = useAct(Any, "POST", "release/advance", [["release"], ["proposals"]]);
  const f = useFields({ ref: "" });
  return (
    <Sec title="Release pipeline" note="candidate → evaluated → gated (safety gate) → signed (quorum if k>1) → published">
      <div className="row"><input size={30} placeholder="checkpoint ref (e.g. run:abc)" {...f.bind("ref")} /><button onClick={() => adv.mutate({ ref: f.v.ref.trim(), ckpt: f.v.ref.trim() })}>advance</button><Err m={adv} /></div>
      {rel.data && <DataTable rows={rel.data.items} cols={[["ref", "ref"], ["stage", "stage"]]} />}
    </Sec>
  );
}

function Sponsorship() {
  const f = useFields({ lang: "en", node: "", role: "receiver", ceiling: "5", scope: "compute", loss: "0.5", severity: "1" });
  const lang = f.v.lang as "en" | "pt", w = SP[lang];
  const home = useAct(Home, "GET", () => `sponsor/home?node=${encodeURIComponent(f.v.node.trim())}`);
  const prev = useAct(Commit, "POST", "sponsor/commitment"), risk = useAct(Any, "POST", "sponsor/simulate");
  const counts = Object.entries(Object.groupBy(home.data?.invitees ?? [], (i) => i.health)).map(([k, v]) => [k, v!.length] as const);
  return (
    <Sec title="Sponsorship / Patrocínio">
      <div className="row">
        <Lbl t="language"><select {...f.bind("lang")}><option value="en">English</option><option value="pt">Português</option></select></Lbl>
        <Lbl t="node"><input size={14} {...f.bind("node")} /></Lbl><button onClick={() => home.mutate(undefined)}>load</button><Err m={home} />
      </div>
      {home.data && (
        <div role="status" aria-live="polite">
          <div>{w.cap} {home.data.capacity.remaining} {w.more} ({home.data.capacity.total})</div>
          <details><summary>{w.why}</summary><Json data={home.data.capacity.inputs} /></details>
          <ul>{counts.map(([k, n]) => <li key={k}>{n} {(w.h as Record<string, string>)[k] ?? k}</li>)}</ul>
          <p className="muted">{home.data.commitment[lang]}</p>
        </div>
      )}
      <div className="row">
        <Lbl t="role"><select {...f.bind("role")}><option>receiver</option><option>contributor</option></select></Lbl>
        <Lbl t="ceiling"><input size={3} {...f.bind("ceiling")} /></Lbl>
        <Lbl t="scope"><select {...f.bind("scope")}><option>compute</option><option>data</option><option>relay</option></select></Lbl>
        <button onClick={() => prev.mutate({ role: f.v.role, ceiling: f.num("ceiling"), scope: [f.v.scope] })}>preview commitment</button>
      </div>
      {prev.data && <pre>{prev.data.en + "\n\n" + prev.data.pt}</pre>}
      <div className="row">
        <Lbl t="invitee loss"><input size={4} {...f.bind("loss")} /></Lbl><Lbl t="severity"><input size={3} {...f.bind("severity")} /></Lbl>
        <button onClick={() => risk.mutate({ loss: f.num("loss"), severity: f.num("severity") })}>what would a bad event cost me?</button><Err m={risk} />
      </div>
      {Array.isArray(risk.data) && <DataTable rows={risk.data as Record<string, unknown>[]} cols={Object.keys((risk.data[0] ?? {}) as object).map((k) => [k, k])} />}
    </Sec>
  );
}

function Onboarding() {
  const f = useFields({ lang: "en", cpu: "8", ram: "16", vram: "0", up: "20", nat: "port-restricted" });
  const steps = useQuery({ queryKey: ["onb-steps", f.v.lang], queryFn: () => api(Steps, "GET", `onboarding/steps?lang=${f.v.lang}`) });
  const rec = useAct(Onb, "POST", "onboarding/recommend");
  const go = () => rec.mutate({ hw: { cpuCores: f.num("cpu"), ramGB: f.num("ram"), diskGB: 100, gpu: f.num("vram") ? { vramGB: f.num("vram") } : undefined, backend: f.num("vram") ? "webgpu" : "cpu" }, net: { nat: f.v.nat, downMbps: 100, upMbps: f.num("up") } });
  return (
    <Sec title="Onboarding">
      <div className="row">
        <Lbl t="language"><select {...f.bind("lang")}><option value="en">English</option><option value="pt">Português</option></select></Lbl>
        <Lbl t="cores"><input size={2} {...f.bind("cpu")} /></Lbl><Lbl t="RAM GB"><input size={3} {...f.bind("ram")} /></Lbl><Lbl t="VRAM GB"><input size={3} {...f.bind("vram")} /></Lbl><Lbl t="up Mbps"><input size={4} {...f.bind("up")} /></Lbl>
        <Lbl t="NAT"><select {...f.bind("nat")}>{["open", "port-restricted", "symmetric", "cgnat", "udp-blocked"].map((n) => <option key={n}>{n}</option>)}</select></Lbl>
        <button onClick={go}>recommend</button><Err m={rec} />
      </div>
      {rec.data && <div><b>{rec.data.mode} → {rec.data.role}</b>{rec.data.relayNeeded && " (relay)"} · ~{rec.data.monthlyGB} GB/month{rec.data.texts[f.v.lang]?.map((t) => <div key={t}>{t}</div>)}</div>}
      <ol>{steps.data?.map((s) => <li key={s.step}>{s.text}</li>)}</ol>
    </Sec>
  );
}
