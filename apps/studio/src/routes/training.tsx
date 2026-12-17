import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type } from "arktype";
import { api } from "../lib/api";
import { stateQuery } from "../lib/db";
import { Job, Ok, TrainForm } from "../lib/schemas";
import { Err, Lbl, LineChart, Sec, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/training")({ component: Training });

const opt = (xs: string[]) => xs.map((x) => <option key={x}>{x}</option>);

function Training() {
  const { data: state } = useQuery(stateQuery());
  const { data: job } = useQuery({ queryKey: ["job"], queryFn: () => api(Job, "GET", "job"), refetchInterval: 1000 });
  const f = useFields({
    mixture: "", init: "", strategy: "sync", steps: "200", workers: "2", batch: "8", ctx: "64", dim: "64", heads: "4", layers: "2", lr: "0.003", rank: "0", alpha: "",
    localSteps: "1", codec: "f32", checkpointing: false, teacher: "", temp: "2", backend: "cpu", clip: "0", noise: "0", maxEps: "0", secure: false, aggregator: "mean", replicas: "1", viaChunks: false,
  });
  const n = f.num, v = f.v, R = [["job"], ["perf"]];
  const body = {
    mixture: v.mixture || state?.workspace.mixtures[0]?.id, strategy: v.strategy, steps: n("steps"), workers: n("workers"), batch: n("batch"), ctx: n("ctx"), dim: n("dim"), heads: n("heads"), layers: n("layers"), lr: n("lr"), rank: n("rank"),
    localSteps: n("localSteps"), codec: v.codec, checkpointing: v.checkpointing, temp: n("temp"), backend: v.backend, clip: n("clip"), noise: n("noise"), maxEps: n("maxEps"), secure: v.secure, aggregator: v.aggregator, replicas: n("replicas"), viaChunks: v.viaChunks,
    ...(v.init ? { init: v.init } : {}), ...(v.teacher ? { teacher: v.teacher } : {}), ...(v.alpha ? { alpha: n("alpha") } : {}), // alpha is the LoRA alpha with a rank, the distillation weight with a teacher
  };
  const form = TrainForm(body), bad = form instanceof type.errors;
  const start = useAct(Ok, "POST", "train", R), stop = useAct(Ok, "POST", "stop", R);
  const sz = (k: Parameters<typeof f.bind>[0], w = 5) => <Lbl t={k}><input size={w} {...f.bind(k)} /></Lbl>;
  return (
    <>
      <Sec title="Train">
        <div className="row">
          <Lbl t="start from"><select {...f.bind("init")}><option value="">scratch</option>{opt(state?.bases ?? [])}</select></Lbl>
          <Lbl t="mixture"><select {...f.bind("mixture")}>{opt(state?.workspace.mixtures.map((m) => m.id) ?? [])}</select></Lbl>
          <Lbl t="strategy"><select {...f.bind("strategy")}>{opt(["sync", "async"])}</select></Lbl>
          {sz("steps")}{sz("workers", 2)}{sz("batch", 2)}{sz("ctx", 3)}
        </div>
        <div className="row">{sz("dim", 3)}{sz("heads", 2)}{sz("layers", 2)}{sz("lr", 6)}{sz("rank", 2)}{sz("alpha", 3)}</div>
        <details>
          <summary>cost, privacy and robustness</summary>
          <div className="row">
            <Lbl t="local steps (DiLoCo)"><input size={2} {...f.bind("localSteps")} /></Lbl>
            <Lbl t="codec"><select {...f.bind("codec")}>{opt(["f32", "bf16", "int8", "topk8:0.1", "topk8:0.02"])}</select></Lbl>
            <label title="recompute activations in backward: less memory, ~1/3 more compute"><input type="checkbox" {...f.check("checkpointing")} /> checkpointing</label>
            <Lbl t="teacher"><select {...f.bind("teacher")}><option value="">none</option>{opt(state?.bases ?? [])}</select></Lbl>{sz("temp", 3)}
            <Lbl t="backend"><select {...f.bind("backend")}>{opt(["cpu", "blocked"])}</select></Lbl>
          </div>
          <div className="row">
            <Lbl t="clip"><input size={3} title="L2 bound per worker update; 0 = off" {...f.bind("clip")} /></Lbl><Lbl t="noise z"><input size={3} {...f.bind("noise")} /></Lbl><Lbl t="max ε"><input size={3} {...f.bind("maxEps")} /></Lbl>
            <label title="coordinator only sees the sum"><input type="checkbox" {...f.check("secure")} /> secure sum</label>
            <Lbl t="defence"><select {...f.bind("aggregator")}>{opt(["mean", "median", "trimmed:0.2", "krum", "plain"])}</select></Lbl>
            <Lbl t="replicas"><input size={2} title="2 = every shard computed by two workers and cross-checked" {...f.bind("replicas")} /></Lbl>
            <label title="workers fetch the base and datasets by hash from this node"><input type="checkbox" {...f.check("viaChunks")} /> via chunk store</label>
          </div>
        </details>
        <div className="row">
          <button disabled={bad || start.isPending} onClick={() => start.mutate(form)}>start</button><button onClick={() => stop.mutate({})}>stop</button>
          {bad && <span className="muted">{form.summary}</span>}<Err m={start} />
        </div>
      </Sec>
      {job && (
        <Sec title="Run" note={<>{job.done ? "done" : "running"} · step {job.step}/{job.steps} · {job.workers} workers · {job.strategy} · loss {job.history.at(-1)?.toFixed(3) ?? "-"}{job.port && <> · external workers: <code>bun packages/server/src/cli.ts worker --url http://HOST:{job.port}</code></>}</>}>
          <LineChart values={job.history} label="loss" />
        </Sec>
      )}
    </>
  );
}
