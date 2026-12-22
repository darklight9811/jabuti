import { Link } from "@tanstack/react-router";
import { PageHeader } from "@/features/shell/ui/page-header";
import { type } from "arktype";
import { Braces, Check, FolderOpen, GitBranch, Globe, Loader2, Search, Sparkles, Type } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { Select } from "@/shared/ui/select";
import { Textarea } from "@/shared/ui/textarea";
import { useFields } from "@/shared/lib/form";
import { registerFolder } from "@/features/datasets/app/sources";
import { MODALITIES, HfHit } from "@/features/datasets/domain/schemas";
import { useImportScrape, useImportText, useImportGit, useImportOpenRouter, useSaveSynthetic } from "@/features/datasets/io/hooks";
import { HfImport } from "@/features/datasets/ui/hf-import";
import { HfJobs } from "@/features/datasets/ui/hf-jobs";
import { HuggingFace } from "@/features/datasets/ui/hugging-face";
import { Field } from "@/features/datasets/ui/import-panel";
import { SyntheticFields, SYNTHETIC_EXAMPLE } from "@/features/datasets/ui/synthetic-fields";
import { ModelSelect } from "@/features/openrouter/ui/model-select";
import { useOpenRouterConfig } from "@/features/openrouter/io/hooks";

const SOURCES = [
  { id: "hf", icon: Search, title: "Hugging Face", hint: "Public datasets, copied here or streamed while training", note: "Pick a dataset. Its licence decides what you may do with its text." },
  {
    id: "scrape",
    icon: Globe,
    title: "Web pages",
    hint: "Follow the links of a site",
    note: "One start URL per line. It follows links on the same site up to the page limit. Check each site's terms and licence before training on it.",
  },
  { id: "text", icon: Type, title: "Raw text", hint: "Paste documents", note: "Paste text. Separate documents with a line containing only ---." },
  {
    id: "git",
    icon: GitBranch,
    title: "Git repository",
    hint: "Source, docs and config of a public repository",
    note: "Public http(s) repository, shallow clone. Keeps source, docs and config files (up to 2000 files of 200 KB), each starting with its path; skips lockfiles, node_modules and binaries.",
  },
  {
    id: "ai",
    icon: Sparkles,
    title: "AI generated",
    hint: "A model on OpenRouter writes the documents",
    note: "A model writes one document per request from your instruction, each one different from the others. This uses your OpenRouter credit.",
  },
  {
    id: "synthetic",
    icon: Braces,
    title: "Synthetic dataset",
    hint: "Code that writes the samples, with faker",
    note: "Your code runs once per sample, each time the dataset is read, in a sandbox with no files or network. The seed is fixed, so it gives the same data every time.",
  },
  {
    id: "folder",
    icon: FolderOpen,
    title: "Existing folder",
    hint: "Files already on the server's machine",
    note: "Every file inside becomes one entry; nothing is copied. Images, audio and video are tokenized by the built-in tokenizers (JPEG, MP3 and video need ffmpeg installed).",
  },
] as const;
type SourceId = (typeof SOURCES)[number]["id"];

const EMPTY = { name: "", lic: "", urls: "", limit: "10", text: "", repo: "", stream: true, ask: "", count: "10", model: "", temp: "1", path: "", mod: "text", code: SYNTHETIC_EXAMPLE, runs: "1000" };

/** A new dataset in three steps: where the text comes from, what to take, and what to call it. */
export function ImportPage() {
  const f = useFields({ ...EMPTY }),
    [source, setSource] = useState<SourceId | null>(null),
    [step, setStep] = useState(0),
    [term, setTerm] = useState(""),
    [pick, setPick] = useState<HfHit | null>(null),
    [folder, setFolder] = useState("");
  const cfg = useOpenRouterConfig(),
    scrape = useImportScrape(),
    text = useImportText(),
    git = useImportGit(),
    ai = useImportOpenRouter(),
    synthetic = useSaveSynthetic();
  const run = source === "scrape" ? scrape : source === "text" ? text : source === "git" ? git : source === "ai" ? ai : source === "synthetic" ? synthetic : null,
    cur = SOURCES.find((s) => s.id === source),
    steps = ["Source", source === "hf" ? "Dataset" : "Content", "Details"];
  const reset = () => [scrape, text, git, ai, synthetic].forEach((m) => m.reset());
  const start = (id: SourceId) => {
    if (id !== source) {
      f.set({ ...EMPTY, lic: id === "ai" || id === "synthetic" ? "synthetic" : "" });
      setPick(null);
    }
    reset();
    setFolder("");
    setSource(id);
    setStep(1);
  };
  const filled =
    source === "scrape"
      ? !!f.v.urls.trim()
      : source === "text"
        ? !!f.v.text.trim()
        : source === "git"
          ? !!f.v.repo.trim()
          : source === "ai"
            ? !!f.v.ask.trim() && !!cfg.data?.keySet && !!(f.v.model.trim() || cfg.data.model)
            : source === "synthetic"
              ? !!f.v.code.trim() && f.num("runs") >= 1
              : source === "folder"
                ? !!f.v.path.trim()
                : !!pick;
  const create = () => {
    const name = f.v.name.trim(),
      license = f.v.lic;
    if (source === "scrape") scrape.mutate({ name, urls: f.v.urls, license, limit: Math.min(500, Math.max(1, f.num("limit") || 10)) });
    else if (source === "text") text.mutate({ name, text: f.v.text, license });
    else if (source === "git") git.mutate({ name, url: f.v.repo, license, stream: f.v.stream });
    else if (source === "ai") ai.mutate({ name, instruction: f.v.ask, count: Math.min(200, Math.max(1, f.num("count") || 10)), model: f.v.model, temperature: f.num("temp"), license });
    else if (source === "synthetic") synthetic.mutate({ name, code: f.v.code, count: f.num("runs"), license });
    else if (source === "folder") setFolder(registerFolder({ name, path: f.v.path, lic: license, mod: f.v.mod }));
  };
  const done = !!run?.data || !!folder;

  return (
    <div className="space-y-6">
      <PageHeader
        crumbs={[{ label: "Entries", to: "/entries" }, { label: "Import" }]}
        title="Import"
        description="A new dataset in three steps: where the text comes from, what to take, and what to call it."
      />

      <ol className="flex flex-wrap gap-2 text-sm" aria-label="Steps">
        {steps.map((label, i) => (
          <li key={label}>
            <button
              type="button"
              disabled={i > step}
              aria-current={i === step ? "step" : undefined}
              onClick={() => setStep(i)}
              className={`flex items-center gap-2 rounded-md border px-3 py-1.5 ${i === step ? "border-primary bg-primary/5 text-primary" : "text-muted-foreground"} ${i < step ? "hover:bg-accent" : ""}`}
            >
              <span className="tabular-nums">{i < step ? <Check className="size-4" /> : i + 1}</span>
              {label}
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SOURCES.map((s) => (
            <button key={s.id} type="button" onClick={() => start(s.id)} className={`grid gap-1 rounded-lg border p-4 text-left hover:bg-accent ${source === s.id ? "border-primary" : ""}`}>
              <span className="flex items-center gap-2 font-medium text-primary">
                <s.icon className="size-4" />
                {s.title}
              </span>
              <span className="text-sm text-muted-foreground">{s.hint}</span>
            </button>
          ))}
        </div>
      )}

      {step === 1 && source === "hf" && (
        <HuggingFace
          term={term}
          onTerm={setTerm}
          onPick={(x) => {
            setPick(x);
            setStep(2);
          }}
        />
      )}

      {step === 2 && source === "hf" && pick && (
        <>
          <HfImport key={pick.id} pick={pick} />
          <HfJobs />
        </>
      )}

      {cur && source !== "hf" && step > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-primary [&_svg]:size-4">
              <cur.icon />
              {cur.title}
            </CardTitle>
            <CardDescription>{cur.note}</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (step === 1 && filled) setStep(2);
                else if (step === 2 && f.v.name.trim() && !run?.isPending && !done) create();
              }}
            >
              {step === 1 && source === "scrape" && (
                <>
                  <Textarea rows={4} aria-label="Start URLs" placeholder="https://pt.wikipedia.org/wiki/Jabuti" {...f.bind("urls")} />
                  <Field label="Max pages (1 to 500)">
                    <Input type="number" min={1} max={500} {...f.bind("limit")} />
                  </Field>
                </>
              )}
              {step === 1 && source === "text" && <Textarea rows={10} aria-label="Text" {...f.bind("text")} />}
              {step === 1 && source === "git" && (
                <>
                  <Field label="Repository URL">
                    <Input placeholder="https://github.com/owner/repo" {...f.bind("repo")} />
                  </Field>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-primary" {...f.check("stream")} /> Fetch during training and tokenization instead of keeping a copy
                  </label>
                </>
              )}
              {step === 1 && source === "ai" && (
                <>
                  {cfg.data && !cfg.data.keySet && (
                    <p className="rounded-md bg-destructive/10 p-3 text-sm">
                      No OpenRouter key yet. Add one in{" "}
                      <Link to="/settings" className="underline">
                        Settings
                      </Link>{" "}
                      (Keys tab).
                    </p>
                  )}
                  <Field label="What should the documents be?">
                    <Textarea rows={4} placeholder="e.g. Short Brazilian Portuguese dialogues between a customer and a bank clerk, about 150 words each." {...f.bind("ask")} />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Documents (1 to 200)">
                      <Input type="number" min={1} max={200} {...f.bind("count")} />
                    </Field>
                    <Field label="Model">
                      <ModelSelect label="Model" none={cfg.data?.model ? `Default (${cfg.data.model})` : "Pick a model"} value={f.v.model} onChange={(model) => f.set({ ...f.v, model })} />
                    </Field>
                    <Field label="Temperature">
                      <Input type="number" min={0} max={2} step={0.1} {...f.bind("temp")} />
                    </Field>
                  </div>
                </>
              )}
              {step === 1 && source === "synthetic" && <SyntheticFields code={f.v.code} count={f.v.runs} onCode={(code) => f.set({ ...f.v, code })} onCount={(runs) => f.set({ ...f.v, runs })} />}
              {step === 1 && source === "folder" && (
                <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
                  <Field label="Folder path">
                    <Input placeholder="C:/data/corpus or /srv/corpus" {...f.bind("path")} />
                  </Field>
                  <Field label="Contains">
                    <Select className="h-9" {...f.bind("mod")}>
                      {MODALITIES.map(([v, t]) => (
                        <option key={v} value={v}>
                          {t}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              )}
              {step === 2 && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Name">
                    <Input placeholder="my-dataset" autoFocus {...f.bind("name")} />
                  </Field>
                  <Field label="Licence">
                    <Input placeholder="e.g. CC-BY-4.0" {...f.bind("lic")} />
                  </Field>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" onClick={() => setStep(step - 1)}>
                  Back
                </Button>
                {step === 1 ? (
                  <Button type="submit" disabled={!filled}>
                    Next
                  </Button>
                ) : done ? (
                  <Button
                    type="button"
                    onClick={() => {
                      reset();
                      setSource(null);
                      setStep(0);
                    }}
                  >
                    Import another
                  </Button>
                ) : (
                  <Button type="submit" disabled={!f.v.name.trim() || run?.isPending}>
                    {run?.isPending && <Loader2 className="animate-spin" />}
                    {source === "folder" ? "Register" : source === "ai" ? "Generate" : source === "synthetic" || (source === "git" && f.v.stream) ? "Add" : "Import"}
                  </Button>
                )}
                {run?.error && <span className="text-sm text-destructive">{run.error.message}</span>}
              </div>
              {step === 2 &&
                run?.data &&
                (source === "synthetic" ? (
                  <p className="text-sm text-primary">Added. The code runs each time it is read.</p>
                ) : "stream" in run.data ? (
                  <p className="text-sm text-primary">Added. It is fetched each time it is read.</p>
                ) : (
                  <p className="text-sm text-primary">
                    Started in the background. It keeps going if you leave this page.{" "}
                    <Link to="/operations" className="underline">
                      Follow it on Operations
                    </Link>
                  </p>
                ))}
              {step === 2 && folder && (
                <p className="text-sm text-primary">
                  Added <b>{folder}</b>.{" "}
                  <Link to="/entries/$id" params={{ id: folder }} className="underline">
                    View entries
                  </Link>
                </p>
              )}
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
