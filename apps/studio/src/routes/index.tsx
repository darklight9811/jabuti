import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { api } from "../lib/api";
import { Job } from "../lib/schemas";
import { LineChart } from "../lib/ui";

export const Route = createFileRoute("/")({ component: Overview });

function Overview() {
  const { data: job, error } = useQuery({ queryKey: ["job"], queryFn: () => api(Job, "GET", "job"), refetchInterval: 1000 });
  return (
    <section>
      <h2>Live run</h2>
      {error ? <div className="err">model server unreachable: {error.message}. Start it with <code>bun run serve</code>.</div> : !job ? <div className="muted">no run in progress: start one under Training.</div> : (
        <>
          <div className="muted">step {job.step}/{job.steps} · {job.workers} workers · {job.strategy} · {job.done ? "done" : "running"}</div>
          <LineChart values={job.history} label="loss" />
        </>
      )}
    </section>
  );
}
