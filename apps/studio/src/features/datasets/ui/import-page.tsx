import { Link } from "@tanstack/react-router";
import { PageHeader } from "@/features/shell/ui/page-header";
import { type } from "arktype";
import { Check, FolderOpen, GitBranch, Globe, Search, Sparkles, Type } from "lucide-react";
import { Input } from "@/shared/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { Textarea } from "@/shared/ui/textarea";
import { useFields } from "@/shared/lib/form";
import { useImportScrape, useImportText, useImportGit, useImportOpenRouter } from "@/features/datasets/io/hooks";
import { HuggingFace } from "@/features/datasets/ui/hugging-face";
import { Field, Panel } from "@/features/datasets/ui/import-panel";
import { Register } from "@/features/datasets/ui/register-folder";
import { useOpenRouterConfig } from "@/features/openrouter/io/hooks";

/** Three ways to build a dataset; each writes text files under storage/datasets/<name> and adds a folder source (see Data). */
export function ImportPage() {
  const f = useFields({
    sName: "",
    urls: "",
    sLic: "",
    limit: "10",
    tName: "",
    text: "",
    tLic: "",
    gName: "",
    repo: "",
    gLic: "",
    gStream: false,
    aName: "",
    ask: "",
    count: "10",
    aModel: "",
    aTemp: "1",
    aLic: "synthetic",
  });
  const cfg = useOpenRouterConfig(),
    ai = useImportOpenRouter();
  const scrape = useImportScrape(),
    text = useImportText(),
    git = useImportGit();
  return (
    <div className="space-y-6">
      <PageHeader
        crumbs={[{ label: "Entries", to: "/entries" }, { label: "Import" }]}
        title="Import"
        description={"Import a new dataset from web pages, pasted text, a git repository, Hugging Face, an AI model or an existing folder."}
      />
      <Tabs defaultValue="scrape">
        <TabsList>
          <TabsTrigger value="scrape">
            <Globe />
            Web pages
          </TabsTrigger>
          <TabsTrigger value="text">
            <Type />
            Raw text
          </TabsTrigger>
          <TabsTrigger value="git">
            <GitBranch />
            Git repository
          </TabsTrigger>
          <TabsTrigger value="hf">
            <Search />
            Hugging Face
          </TabsTrigger>
          <TabsTrigger value="ai">
            <Sparkles />
            AI generated
          </TabsTrigger>
          <TabsTrigger value="folder">
            <FolderOpen />
            Existing folder
          </TabsTrigger>
        </TabsList>
        <TabsContent value="scrape">
          <Panel
            icon={<Globe />}
            title="Scrape web pages"
            m={scrape}
            label="Scrape"
            ready={!!f.v.sName && !!f.v.urls.trim()}
            note="One start URL per line. It follows links on the same site up to the page limit (default 10, at most 500). Check each site's terms and licence before training on it."
            go={() => scrape.mutate({ name: f.v.sName, urls: f.v.urls, license: f.v.sLic, limit: Math.min(500, Math.max(1, f.num("limit") || 10)) })}
          >
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Name">
                <Input placeholder="my-pages" {...f.bind("sName")} />
              </Field>
              <Field label="Licence">
                <Input placeholder="e.g. CC-BY-4.0" {...f.bind("sLic")} />
              </Field>
              <Field label="Max pages">
                <Input type="number" min={1} max={500} {...f.bind("limit")} />
              </Field>
            </div>
            <Textarea rows={4} placeholder="https://pt.wikipedia.org/wiki/Jabuti" {...f.bind("urls")} />
          </Panel>
        </TabsContent>
        <TabsContent value="text">
          <Panel
            icon={<Type />}
            title="Raw text"
            m={text}
            label="Create"
            ready={!!f.v.tName && !!f.v.text.trim()}
            note="Paste text. Separate documents with a line containing only ---."
            go={() => text.mutate({ name: f.v.tName, text: f.v.text, license: f.v.tLic })}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">
                <Input placeholder="my-text" {...f.bind("tName")} />
              </Field>
              <Field label="Licence">
                <Input placeholder="e.g. CC0-1.0" {...f.bind("tLic")} />
              </Field>
            </div>
            <Textarea rows={8} {...f.bind("text")} />
          </Panel>
        </TabsContent>
        <TabsContent value="git">
          <Panel
            icon={<GitBranch />}
            title="Git repository"
            m={git}
            label={f.v.gStream ? "Add" : "Clone"}
            ready={!!f.v.gName && !!f.v.repo.trim()}
            note="Public http(s) repository, shallow clone. Keeps source, docs and config files (up to 2000 files of 200 KB), each starting with its path; skips lockfiles, node_modules and binaries. Respect the repository's licence."
            go={() => git.mutate({ name: f.v.gName, url: f.v.repo, license: f.v.gLic, stream: f.v.gStream })}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">
                <Input placeholder="my-repo" {...f.bind("gName")} />
              </Field>
              <Field label="Licence">
                <Input placeholder="e.g. MIT" {...f.bind("gLic")} />
              </Field>
            </div>
            <Field label="Repository URL">
              <Input placeholder="https://github.com/owner/repo" {...f.bind("repo")} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-primary" {...f.check("gStream")} /> Fetch during training and tokenization instead of keeping a copy
            </label>
          </Panel>
        </TabsContent>
        <TabsContent value="hf">
          <HuggingFace />
        </TabsContent>
        <TabsContent value="ai">
          <Panel
            icon={<Sparkles />}
            title="AI generated (OpenRouter)"
            m={ai}
            label="Generate"
            ready={!!f.v.aName && !!f.v.ask.trim() && !!cfg.data?.keySet && !!(f.v.aModel.trim() || cfg.data.model)}
            note="A model writes one document per request from your instruction, each one different from the others. This uses your OpenRouter credit. Check the model's terms before training on its output."
            go={() => ai.mutate({ name: f.v.aName, instruction: f.v.ask, count: Math.min(200, Math.max(1, f.num("count") || 10)), model: f.v.aModel, temperature: f.num("aTemp"), license: f.v.aLic })}
          >
            {cfg.data && !cfg.data.keySet && (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
                No OpenRouter key yet. Add one in{" "}
                <Link to="/settings" className="underline">
                  Settings
                </Link>{" "}
                (Keys tab).
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">
                <Input placeholder="my-synthetic" {...f.bind("aName")} />
              </Field>
              <Field label="Licence">
                <Input placeholder="synthetic" {...f.bind("aLic")} />
              </Field>
            </div>
            <Field label="What should the documents be?">
              <Textarea rows={4} placeholder="e.g. Short Brazilian Portuguese dialogues between a customer and a bank clerk, about 150 words each." {...f.bind("ask")} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Documents (1 to 200)">
                <Input type="number" min={1} max={200} {...f.bind("count")} />
              </Field>
              <Field label={`Model${cfg.data?.model ? ` (default ${cfg.data.model})` : ""}`}>
                <Input placeholder={cfg.data?.model || "provider/model"} {...f.bind("aModel")} />
              </Field>
              <Field label="Temperature">
                <Input type="number" min={0} max={2} step={0.1} {...f.bind("aTemp")} />
              </Field>
            </div>
          </Panel>
        </TabsContent>
        <TabsContent value="folder">
          <Register />
        </TabsContent>
      </Tabs>
    </div>
  );
}
