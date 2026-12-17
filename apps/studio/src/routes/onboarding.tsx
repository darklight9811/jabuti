import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { Sec } from "../lib/ui";
import { clearServerUrl, getServerUrl, setServerUrl } from "../lib/server-url";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/onboarding")({ component: Onboarding });

const Health = type({ ok: "boolean", name: "string", url: "string" });
const StorageList = type({ keys: "string[]", empty: "boolean" });
const Steps = type({ step: "string", text: "string" }).array();

const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => <Sec title={`${n}/4 · ${title}`}>{children}</Sec>;

/**
 * Setup wizard: server URL, storage, joining the network. The root route renders it instead of the app (no nav, no way around it)
 * until a server URL is saved; /onboarding reruns it later.
 */
export function Onboarding() {
  const [step, setStep] = useState(0);
  const [url, setUrl] = useState(getServerUrl() || "http://localhost:3000");
  const [err, setErr] = useState(""), [who, setWho] = useState(() => localStorage.getItem("jabuti-who") ?? "");
  const saveWho = () => { if (who.trim()) localStorage.setItem("jabuti-who", who.trim()); setStep(3); };
  const ready = step > 0; // past step 1 the URL is saved and verified
  const storage = useQuery({ queryKey: ["storage"], queryFn: () => api(StorageList, "GET", "storage"), enabled: ready });
  const steps = useQuery({ queryKey: ["onboarding-steps"], queryFn: () => api(Steps, "GET", "onboarding/steps?lang=en"), enabled: ready });

  const connect = async () => {
    setErr("");
    try {
      const clean = url.trim().replace(/\/+$/, ""), out = Health(await (await fetch(`${clean}/health`)).json());
      if (out instanceof type.errors) throw new Error("that is not a jabuti model server");
      setServerUrl(clean);
      setStep(1);
    } catch (e) { setErr(`cannot connect: ${(e as Error).message}`); }
  };
  const nav = (back: number, next: ReactNode) => <div className="my-1.5 flex flex-wrap items-center gap-2"><Button variant="outline" size="sm" onClick={() => setStep(back)}>back</Button>{next}</div>;

  return (
    <div className="mx-auto max-w-xl py-8">
      <h1 className="text-2xl font-semibold">Welcome to jabuti</h1>
      {step === 0 && (
        <Step n={1} title="Model server">
          <div className="text-sm text-muted-foreground">Where is your model server running? Start one with <code>bun run serve</code>.</div>
          <div className="my-1.5 flex flex-wrap items-center gap-2">
            <Input className="w-auto" value={url} placeholder="http://localhost:3000" style={{ width: 320 }} autoFocus onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && connect()} />
            <Button variant="outline" size="sm" onClick={connect}>connect</Button>
            {getServerUrl() && <Button variant="outline" size="sm" onClick={() => { clearServerUrl(); location.assign("/"); }}>forget saved URL</Button>}
          </div>
          {err && <div className="text-sm text-destructive">{err}. The server allows the studio on :3001; set JABUTI_ORIGINS for another origin.</div>}
        </Step>
      )}
      {step === 1 && (
        <Step n={2} title="Storage">
          <div className="text-sm text-muted-foreground">S3-compatible object storage on <code>{getServerUrl()}</code>: training data, datasets, generated files.</div>
          {storage.error ? <div className="text-sm text-destructive">{storage.error.message}</div> : storage.data ? <div>{storage.data.empty ? "Empty so far: add objects with PUT /api/storage/<key>." : `${storage.data.keys.length} object(s): ${storage.data.keys.join(", ")}`}</div> : <div className="text-sm text-muted-foreground">loading…</div>}
          {nav(0, <Button variant="outline" size="sm" onClick={() => setStep(2)}>next</Button>)}
        </Step>
      )}
      {step === 2 && (
        <Step n={3} title="Annotator">
          <div className="text-sm text-muted-foreground">Your name goes on the instructions, reviews and preferences you add. It stays in this browser, and you can change it later in Settings.</div>
          <Input className="my-1.5" value={who} placeholder="your name (optional)" autoFocus onChange={(e) => setWho(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveWho()} />
          {nav(1, <Button variant="outline" size="sm" onClick={saveWho}>{who.trim() ? "save and continue" : "skip"}</Button>)}
        </Step>
      )}
      {step === 3 && (
        <Step n={4} title="Joining the network">
          {steps.data ? <ol>{steps.data.map((s) => <li key={s.step}>{s.text}</li>)}</ol> : <div className="text-sm text-muted-foreground">{steps.error?.message ?? "loading…"}</div>}
          {nav(2, <Button variant="outline" size="sm" onClick={() => location.assign("/")}>finish</Button>)}
        </Step>
      )}
    </div>
  );
}
