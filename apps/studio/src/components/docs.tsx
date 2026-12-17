import { Link, useLocation } from "@tanstack/react-router";
import { CircleHelp } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Page = { to: string; title: string; does: string; affects: string };

/** The process, in order. Each step feeds the next, so a change early on shows up in everything after it. */
const PAGES: Page[] = [
  { to: "/entries", title: "Entries", does: "Lists your datasets and the text files (entries) inside each one. Add, view or delete entries, change a dataset's licence and settings, or import a new dataset (web pages, raw text, a git repository or an existing folder).", affects: "Entries are the raw material. A model can only learn what is in them, so their quality, language and licence decide the quality of everything downstream." },
  { to: "/mixtures", title: "Mixtures", does: "A mixture says how much of each dataset the model sees during training, and which tokenizer reads it.", affects: "Training always starts from a mixture. Changing the weights changes what the model is good at (for example more Portuguese or more English)." },
  { to: "/tokenizers", title: "Tokenizers", does: "Tokenizers cut text into the pieces the model reads. Try one on your own text, train a new one from your data, or compare how efficient several are.", affects: "A mixture is tied to a tokenizer. Fewer tokens per word means more text fits in each training step, so training is cheaper and the model sees more." },
  { to: "/training", title: "Training", does: "Starts and watches training runs on a mixture, with presets from a one-minute test to a large model. Finished runs and adapters are kept as models. A Gossip swarm tab simulates training without a coordinator: peers train on their own data and keep averaging weights with random neighbours.", affects: "This produces the models. Every other page that mentions a model (Generate, Evaluation, Performance) works on what is trained here." },
  { to: "/annotation", title: "Annotation", does: "People write ideal answers to questions (instructions), pick the better of two model answers (preferences) and record attempts to make a model misbehave (red-team). Two other people must approve an instruction before it counts.", affects: "Approved instructions are exported as a dataset you can put in a mixture, so human-written examples reach training. Preferences and red-team findings show where a model needs work." },
  { to: "/evals", title: "Evaluation", does: "Scores each model on test tasks, with a Tasks tab (add your own questions) and a head-to-head Compare tab. Also compares a model to its base to catch regressions, runs safety checks and collects human ratings.", affects: "It tells you whether a run is actually better. Use it to decide which model to keep, release or train further." },
  { to: "/performance", title: "Performance", does: "Shows how fast each run trained and what it was bound by (compute, data or network), plus kernel and GPU benchmarks.", affects: "It tells you what to change to train faster: more workers, a different strategy, or a different backend." },
  { to: "/chat", title: "Chat", does: "A conversation with one of your models, kept in this browser. You can attach images and audio (for models trained on them), retry a reply, and press ↑ to reuse a message. The model names each chat. Three helpers sit under the message box: My data puts the best matching passages from your text datasets in front of the question; Think makes the model write its reasoning first; Tools lets it call MCP servers you added in Settings, or you can run a tool yourself and attach the result.", affects: "It is the quickest way to feel what training changed. Models trained on approved annotation instructions answer best, because chat uses the same instruction format. Reasoning, tool calls and naming only work well on models trained on text in those formats." },
  { to: "/models", title: "Models", does: "Lists every model you can use: finished training runs, base models and adapters, with their size and shape. You can chat with one, import an open GPT-2 style model or an adapter, shrink a model to int8, merge an adapter into a base model, delete, and share models with peers.", affects: "Base models are what LoRA training starts from, and merged or shrunk models become new bases. Anything listed here shows up in Chat and Generate." },
  { to: "/generate", title: "Generate", does: "Write a prompt and read the model's continuation. Compare two models side by side, tune temperature, top-k and seed, or use the instruction format; your last runs are kept in this browser.", affects: "It is the quickest sanity check of a model. Gibberish after a short run is normal. It should improve as you train longer on more data." },
  { to: "/settings", title: "Settings", does: "The model server connection, the data policy, the chat's base prompt (its personality and way of speaking), MCP servers, the name you annotate as, and whether WebMCP (the studio's features as tools for a browser agent) is active.", affects: "The server URL decides which workspace the whole studio shows. The data policy limits what may be used for training." },
];

export function DocsButton() {
  const [open, setOpen] = useState(false), here = useLocation().pathname;
  const current = PAGES.find((p) => here === p.to || here.startsWith(p.to + "/") || (p.to === "/entries" && here.startsWith("/datasets")));
  return (
    <>
      <Button variant="ghost" size="icon" aria-label="Help" title="How this page works" onClick={() => setOpen(true)}><CircleHelp /></Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader><DialogTitle>How jabuti works</DialogTitle><DialogDescription>Each page is one step. Work from the top down: what you do early shapes everything after it.</DialogDescription></DialogHeader>
          <p className="rounded-md border bg-muted px-3 py-2 text-sm"><b>Data</b> (Entries) → <b>Mix</b> (Mixtures, Tokenizers) → <b>Train</b> → <b>Check</b> (Evaluation, Performance) → <b>Use</b> (Generate)</p>
          {current && <p className="text-xs text-muted-foreground">You are on <b className="text-primary">{current.title}</b>, highlighted below.</p>}
          <div className="grid gap-3">
            {PAGES.map((p, i) => (
              <section key={p.to} ref={p === current ? (el) => el?.scrollIntoView({ block: "center" }) : undefined} className={`grid gap-1 rounded-lg border p-3 ${p === current ? "border-primary bg-primary/5" : ""}`}>
                <h3 className="font-semibold"><Link to={p.to} onClick={() => setOpen(false)} className="hover:underline"><span className="mr-2 text-muted-foreground">{i + 1}</span>{p.title}</Link></h3>
                <p className="text-sm">{p.does}</p>
                <p className="text-sm text-muted-foreground"><b className="font-medium text-foreground">Effect on the process:</b> {p.affects}</p>
              </section>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
