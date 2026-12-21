import { confirmAsk } from "@/shared/components/dialogs";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Trash2 } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Err } from "@/shared/components/bits";
import { Field } from "@/shared/components/field";
import { Panel } from "@/features/settings/ui/panel";
import { hubTokenQuery, saveHubToken } from "@/features/hub/io/query";

/** The Hugging Face token exports use, stored in the model server's database (never sent back to the browser). */
export function HubKey() {
  const cfg = useQuery(hubTokenQuery(true)),
    save = useMutation(saveHubToken());
  const [token, setToken] = useState("");
  return (
    <Panel title="Hugging Face" note="Lets you export datasets, models and tokenizers. The token is saved on the model server, in its database, and is not shown again.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ token: token.trim() }, { onSuccess: () => setToken("") });
        }}
      >
        <Field
          label="API key"
          hint={cfg.data?.keySet ? `A key ending in ${cfg.data.keyHint} is saved. Type a new one to replace it.` : "Create one with write access at huggingface.co/settings/tokens."}
        >
          <Input type="password" autoComplete="off" placeholder={cfg.data?.keySet ? "••••••••••••" : "hf_…"} value={token} onChange={(e) => setToken(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending || !token.trim()}>
            Save
          </Button>
          {cfg.data?.keySet && (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive hover:bg-destructive/15"
              onClick={async () => (await confirmAsk("Remove the saved token?")) && save.mutate({ token: "" })}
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
