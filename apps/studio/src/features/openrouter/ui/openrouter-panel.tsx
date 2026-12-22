import { confirmAsk } from "@/shared/components/dialogs";
import { type } from "arktype";
import { Check, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { ModelSelect } from "@/features/openrouter/ui/model-select";
import { Err } from "@/shared/components/bits";
import { Any } from "@/shared/lib/query";
import { Field } from "@/shared/components/field";
import { Panel } from "@/features/settings/ui/panel";
import { useOpenRouterConfig, useSaveOpenRouter } from "@/features/openrouter/io/hooks";

/** The OpenRouter key and default model, stored in the model server's database (the key is never sent back to the browser). */
export function OpenRouter() {
  const cfg = useOpenRouterConfig();
  const [key, setKey] = useState(""),
    [model, setModel] = useState<string | null>(null);
  const save = useSaveOpenRouter();
  const shown = model ?? cfg.data?.model ?? "";
  return (
    <Panel title="OpenRouter" note="Lets the Import page have a model write training data. The key is saved on the model server, in its database, and is not shown again.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ ...(key ? { apiKey: key } : {}), model: shown }, { onSuccess: () => setKey("") });
        }}
      >
        <Field label="API key" hint={cfg.data?.keySet ? `A key ending in ${cfg.data.keyHint} is saved. Type a new one to replace it.` : "Create one at openrouter.ai/keys."}>
          <Input type="password" autoComplete="off" placeholder={cfg.data?.keySet ? "••••••••••••" : "sk-or-…"} value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
        <Field label="Default model" hint="The models OpenRouter offers now. You can pick another one per import.">
          <ModelSelect label="Default model" none="No default model" value={shown} onChange={setModel} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending || (!key && shown === (cfg.data?.model ?? ""))}>
            Save
          </Button>
          {cfg.data?.keySet && (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive hover:bg-destructive/15"
              onClick={async () => (await confirmAsk("Remove the saved API key?")) && save.mutate({ apiKey: "" })}
            >
              <Trash2 />
              Remove key
            </Button>
          )}
          {save.isSuccess && (
            <span className="flex items-center gap-1.5 text-sm text-primary">
              <Check className="size-4" />
              Saved
            </span>
          )}
          <Err m={save} />
          {cfg.error && <span className="text-sm text-destructive">{cfg.error.message}</span>}
        </div>
      </form>
    </Panel>
  );
}
