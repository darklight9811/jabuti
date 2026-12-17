import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { useState } from "react";
import { api } from "../lib/api";
import { stateQuery } from "../lib/db";

export const Route = createFileRoute("/generate")({ component: Generate });

function Generate() {
  const { data } = useQuery(stateQuery());
  const [model, setModel] = useState("latest"), [prompt, setPrompt] = useState("the "), [n, setN] = useState(80), [temperature, setT] = useState(0.8);
  const run = useMutation({ mutationFn: () => api(type({ text: "string" }), "POST", "generate", { model, prompt, n, temperature }) });
  return (
    <section>
      <h2>Generate</h2>
      <textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      <div className="row">
        <select value={model} onChange={(e) => setModel(e.target.value)}>
          <option value="latest">latest run</option>
          {data?.adapters.map((a) => <option key={a.name} value={`adapter:${a.name}`}>adapter {a.name}</option>)}
          {data?.runs.map((r) => <option key={r} value={`run:${r}`}>run {r}</option>)}
          {data?.bases.map((b) => <option key={b} value={`base:${b}`}>base {b}</option>)}
        </select>
        <label>tokens <input size={4} value={n} onChange={(e) => setN(+e.target.value)} /></label>
        <label>temperature <input size={4} value={temperature} onChange={(e) => setT(+e.target.value)} /></label>
        <button disabled={run.isPending} onClick={() => run.mutate()}>generate</button>
      </div>
      {run.error && <div className="err">{run.error.message}</div>}
      {run.data && <pre>{prompt + run.data.text}</pre>}
    </section>
  );
}
