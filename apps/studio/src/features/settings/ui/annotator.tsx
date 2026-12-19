import { type } from "arktype";
import { Check } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Field } from "@/shared/components/field";
import { annotatorName, setAnnotatorName } from "@/features/settings/io/annotator";
import { Panel } from "@/features/settings/ui/panel";

/** Who your annotation work is attributed to. Self-declared: it is stored in this browser only. */
export function Annotator() {
  const [saved, setSaved] = useState(annotatorName),
    [name, setName] = useState(saved),
    [ok, setOk] = useState(false);
  const clean = name.trim();
  return (
    <Panel title="Annotator" note="Your name goes on the instructions, reviews and preferences you add. Names are self-declared, and authors cannot review their own items.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!clean) return;
          setAnnotatorName(clean);
          setSaved(clean);
          setOk(true);
          setTimeout(() => setOk(false), 1500);
        }}
      >
        <Field label="Display name" hint="Kept in this browser only. Clearing local data removes it.">
          <Input autoComplete="off" placeholder="your name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!clean || clean === saved}>
            Save
          </Button>
          {saved && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setAnnotatorName("");
                setSaved("");
                setName("");
              }}
            >
              Remove name
            </Button>
          )}
          {ok && (
            <span className="flex items-center gap-1.5 text-sm text-primary">
              <Check className="size-4" />
              Saved
            </span>
          )}
          {!saved && !ok && <span className="text-sm text-muted-foreground">No name set yet. The annotation page will ask for one.</span>}
        </div>
      </form>
    </Panel>
  );
}
