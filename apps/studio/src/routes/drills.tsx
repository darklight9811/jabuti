import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { type } from "arktype";
import { api } from "../lib/api";
import { DataTable, Err, Lbl, Sec, useAct, useFields } from "../lib/ui";

export const Route = createFileRoute("/drills")({ component: Drills });

const Catalog = type({ id: "string", kind: "string", title: "string" }).array();
const Ran = type({ results: type({ scenario: "string", seed: "number", precision: "number", recall: "number", grade: "string" }).array(), md: { en: "string", pt: "string" } });

function Drills() {
  const cat = useQuery({ queryKey: ["drills"], queryFn: () => api(Catalog, "GET", "drills") });
  const f = useFields({ seeds: "1,2,3", lang: "en" });
  const run = useAct(Ran, "POST", "drills/run");
  return (
    <Sec title="Invite-abuse drills" note="Seeded rehearsals of attack and benign scenarios against the abuse rules. Same data the CLI renders (drill list | run | report).">
      <div className="row">
        <Lbl t="seeds"><input size={10} {...f.bind("seeds")} /></Lbl>
        <button disabled={run.isPending} onClick={() => run.mutate({ seeds: f.v.seeds.split(",").map(Number).filter(Boolean) })}>run all</button>
        <select {...f.bind("lang")}><option value="en">English report</option><option value="pt">Relatório PT-BR</option></select><Err m={run} />
      </div>
      <DataTable rows={(cat.data ?? []).map((s) => ({ ...s, grade: [...new Set(run.data?.results.filter((r) => r.scenario === s.id).map((r) => r.grade))].join(" / ") }))} cols={[["id", "id"], ["kind", "kind"], ["title", "title"], ["grade", "grade"]]} />
      {run.data && <pre>{run.data.md[f.v.lang as "en" | "pt"]}</pre>}
    </Sec>
  );
}
