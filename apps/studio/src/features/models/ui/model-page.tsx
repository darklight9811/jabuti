import { confirmAsk, promptAsk } from "@/shared/components/dialogs";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, LineChart, MessageSquare, Merge, Pencil, Share2, Shrink, Trash2, Upload } from "lucide-react";
import { useState, type ReactNode } from "react";
import { CopyButton } from "@/shared/components/copy-button";
import { Err } from "@/shared/components/bits";
import { download } from "@/shared/lib/api";
import { mb } from "@/shared/lib/format";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { PageHeader } from "@/features/shell/ui/page-header";
import { ExportDialog } from "@/features/hub/ui/export-dialog";
import type { HubTarget } from "@/features/hub/io/query";
import { chatWith } from "@/features/models/app/chat-with";
import { Model } from "@/features/models/domain/schemas";
import { count, deleteWarning, modelRef } from "@/features/models/helpers/format";
import { useDeleteModel, useModels, useRenameModel } from "@/features/models/io/hooks";
import { ModelFacts } from "@/features/models/ui/model-details";
import { Namer } from "@/features/models/ui/rename-dialog";
import { usePublish } from "@/features/sharing/io/hooks";
import { LossReport } from "@/features/training/ui/loss-report";

const page = (m: Pick<Model, "kind" | "name">) => ({ to: "/models/$kind/$name" as const, params: { kind: m.kind, name: m.name } });

/** The checkpoints that belong with this one: its best weights or the run they come from, the adapters made on a base model, the base of an adapter. */
const family = (m: Model, all: Model[]) => {
  const root = m.kind === "run" ? m.name.replace(/-best$/, "") : m.name;
  return all.filter(
    (x) =>
      modelRef(x) === modelRef(m) ||
      (m.kind === "run" && x.kind === "run" && x.name.replace(/-best$/, "") === root) ||
      (m.kind === "base" && x.kind === "adapter" && x.base === `base:${m.name}`) ||
      (m.kind === "adapter" && m.base === modelRef(x)),
  );
};

/** One model: what it is on top, then its checkpoints, how it was trained, and its settings (rename, shrink, share, export, delete). */
export function ModelPage({ kind, name }: { kind: string; name: string }) {
  const models = useModels(),
    m = models.data?.find((x) => x.kind === kind && x.name === name),
    go = useNavigate();
  const [namer, setNamer] = useState<{ kind: "quantize" | "merge"; m: Model } | null>(null),
    [exporting, setExporting] = useState<HubTarget | null>(null),
    [loss, setLoss] = useState(false),
    [notice, setNotice] = useState<ReactNode>(null);
  const del = useDeleteModel(),
    ren = useRenameModel(),
    share = usePublish();
  const chat = (x: Model) => {
    chatWith(x);
    void go({ to: "/chat" });
  };
  const facts =
    m &&
    [
      m.kind === "run" ? "trained run" : m.kind === "base" ? "base model" : "adapter",
      m.params != null && `${count(m.params)} parameters`,
      m.cfg && `${m.cfg.layers}×${m.cfg.dim}`,
      mb(m.bytes),
      m.tokenizer,
    ].filter(Boolean);
  return (
    <div className="space-y-6">
      <PageHeader
        crumbs={[{ label: "Models", to: "/models" }, { label: name }]}
        title={name}
        description={
          m ? (
            <>
              {facts!.join(" · ")}
              <span className="block">
                Created {new Date(m.at).toLocaleDateString()}
                {m.base && ` · on ${m.base.replace("base:", "")}`}
                {m.origin && ` · ${m.origin}`}
              </span>
              {m.quantized && (
                <span className="mt-1 flex">
                  <Badge variant="outline">int8</Badge>
                </span>
              )}
            </>
          ) : models.isSuccess ? (
            "This model does not exist (any more)."
          ) : undefined
        }
      >
        {m && (
          <Button onClick={() => chat(m)}>
            <MessageSquare /> Chat
          </Button>
        )}
      </PageHeader>
      {m && (
        <Tabs defaultValue="checkpoints">
          <TabsList>
            <TabsTrigger value="checkpoints">Checkpoints</TabsTrigger>
            <TabsTrigger value="training">Training</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>
          <TabsContent value="checkpoints" className="grid gap-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-full">Checkpoint</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead className="text-right">Step</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                  <TableHead>Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {family(m, models.data ?? []).map((x) => (
                  <TableRow key={modelRef(x)} className={modelRef(x) === modelRef(m) ? "" : "cursor-pointer"} onClick={() => modelRef(x) !== modelRef(m) && void go(page(x))}>
                    <TableCell className="font-medium">
                      {x.name}
                      {modelRef(x) === modelRef(m) && (
                        <Badge variant="outline" className="ml-2">
                          this one
                        </Badge>
                      )}
                      {x.name.endsWith("-best") && x.kind === "run" && <span className="ml-2 text-xs text-muted-foreground">best validation</span>}
                    </TableCell>
                    <TableCell>
                      <Badge variant={x.kind === "base" ? "secondary" : "outline"}>{x.kind}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{x.step}</TableCell>
                    <TableCell className="text-right whitespace-nowrap tabular-nums">{mb(x.bytes)}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{new Date(x.at).toLocaleString()}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="text-xs text-muted-foreground">
              {m.kind === "base"
                ? "Adapters made on this base model are listed with it."
                : m.kind === "adapter"
                  ? "An adapter needs its base model; both are listed."
                  : "A run keeps its last weights and, when validation was measured, its best ones."}
            </p>
          </TabsContent>
          <TabsContent value="training" className="grid max-w-3xl gap-4">
            {m.kind === "base" && m.origin ? (
              <p className="text-sm text-muted-foreground">This model was not trained here: {m.origin}.</p>
            ) : (
              <p className="text-sm text-muted-foreground">
                {m.step.toLocaleString()} training steps{m.cfg ? `, on a ${m.cfg.layers}-layer model ${m.cfg.dim} wide` : ""}
                {m.rank ? `, as a LoRA adapter of rank ${m.rank}` : ""}.
              </p>
            )}
            <ModelFacts m={m} />
            {m.kind !== "base" && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setLoss(true)}>
                  <LineChart /> Loss report
                </Button>
                <Button asChild variant="outline">
                  <Link to="/training">Train again</Link>
                </Button>
              </div>
            )}
          </TabsContent>
          <TabsContent value="settings" className="grid max-w-3xl gap-3">
            {notice && <p className="text-sm text-primary">{notice}</p>}
            <Err m={ren} />
            <Err m={share} />
            <Err m={del} />
            <Setting
              title="Rename"
              note="Same file, new name. Evaluation results recorded under the old name are not carried over."
              icon={<Pencil />}
              label="Rename…"
              onClick={() => rename(m, ren, (to) => void go(page({ kind: m.kind, name: to })))}
            />
            {m.kind !== "adapter" && (
              <Setting
                title="Shrink to int8"
                note="About 4× smaller, with a little rounding error. Saved as a new base model; this one stays."
                icon={<Shrink />}
                label="Shrink…"
                onClick={() => setNamer({ kind: "quantize", m })}
              />
            )}
            {m.kind === "adapter" && (
              <Setting
                title="Merge into its base model"
                note="Bakes the adapter into its base and saves a new base model."
                icon={<Merge />}
                label="Merge…"
                onClick={() => setNamer({ kind: "merge", m })}
              />
            )}
            {m.kind !== "run" && (
              <Setting
                title="Share with peers"
                note="Peers fetch it with a reference."
                icon={<Share2 />}
                label="Share"
                onClick={() =>
                  share.mutate(
                    { kind: m.kind, name: m.name },
                    {
                      onSuccess: (r) =>
                        setNotice(
                          <>
                            Shared. Peers fetch it with <span className="font-mono text-xs">{r.ref.slice(0, 16)}…</span> <CopyButton text={r.ref} label="Copy reference" />
                          </>,
                        ),
                    },
                  )
                }
              />
            )}
            <Setting
              title="Export file"
              note="Download the model file."
              icon={<Download />}
              label="Export"
              onClick={() => void download(`model/download?kind=${m.kind}&name=${encodeURIComponent(m.name)}`, `${m.name}${m.kind === "adapter" ? ".adapter" : ".ckpt"}`)}
            />
            {!(m.kind === "base" && m.origin?.startsWith("imported")) && (
              <Setting
                title="Export to Hugging Face"
                note="Upload it to a repository, private unless you say otherwise."
                icon={<Upload />}
                label="Export…"
                onClick={() => setExporting({ kind: m.kind, name: m.name })}
              />
            )}
            <Setting
              title="Delete"
              note={deleteWarning(m)}
              icon={<Trash2 />}
              label="Delete"
              danger
              onClick={async () => (await confirmAsk(deleteWarning(m))) && del.mutate({ m }, { onSuccess: () => void go({ to: "/models" }) })}
            />
          </TabsContent>
        </Tabs>
      )}
      <Namer target={namer} onClose={() => setNamer(null)} />
      <ExportDialog target={exporting} onClose={() => setExporting(null)} />
      {loss && <LossReport name={name} onClose={() => setLoss(false)} />}
    </div>
  );
}

const rename = async (m: Model, ren: ReturnType<typeof useRenameModel>, then: (to: string) => void) => {
  const to = (await promptAsk(`Rename ${m.name} (letters, digits, . _ -)`, m.name))?.trim();
  if (to && to !== m.name) ren.mutate({ kind: m.kind, name: m.name, to }, { onSuccess: () => then(to) });
};

/** One thing you can do to the model: what it does, and the button. */
function Setting({ title, note, icon, label, onClick, danger }: { title: string; note: string; icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <div className="flex items-center gap-4 rounded-lg border p-3">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{note}</span>
      </div>
      <Button variant={danger ? "destructive" : "outline"} onClick={onClick}>
        {icon} {label}
      </Button>
    </div>
  );
}
