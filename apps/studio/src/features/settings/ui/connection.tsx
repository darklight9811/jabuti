import { confirmAsk } from "@/shared/components/dialogs";
import { Check, Server, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { getServerUrl } from "@/shared/lib/server-url";
import { Empty } from "@/shared/components/bits";
import { Field } from "@/shared/components/field";
import { connect, emptyLocalData } from "@/features/settings/app/connection";
import { Panel } from "@/features/settings/ui/panel";

export function Connection() {
  const [url, setUrl] = useState(getServerUrl),
    [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null),
    [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ ok: true, text: `Connected to ${await connect(url)}.` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message || "could not reach the server" });
    }
    setBusy(false);
  };
  const empty = async () => (await confirmAsk("Empty local data? This forgets the server URL and your saved name, and returns to setup. Nothing on the server is deleted.")) && emptyLocalData();
  return (
    <>
      <Panel title="Model server" note="The server this studio talks to. It is checked before it is saved.">
        <Field label="Server URL">
          <Input value={url} placeholder="http://localhost:3000" onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={busy || !url.trim() || url.trim().replace(/\/+$/, "") === getServerUrl()} onClick={save}>
            Save
          </Button>
          {msg && (
            <span className={`flex items-center gap-1.5 text-sm ${msg.ok ? "text-primary" : "text-destructive"}`}>
              {msg.ok && <Check className="size-4" />}
              {msg.text}
            </span>
          )}
        </div>
      </Panel>
      <Panel title="Local data" note="What this studio keeps in your browser: the server URL and your annotator name. Datasets, mixtures and models live on the server and are not touched.">
        <div>
          <Button variant="destructive" onClick={empty}>
            <Trash2 /> Empty local data
          </Button>
        </div>
      </Panel>
    </>
  );
}
