import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { NativeSelect } from "@/shared/ui/native-select";
import { Textarea } from "@/shared/ui/textarea";
import { Field } from "@/shared/components/field";
import { Ctx, Call, Settings } from "@/features/chat/domain/types";
import { attach } from "@/features/chat/helpers/media";
import { McpTools, McpResult } from "@/features/mcp/domain/schemas";
import { callMcpTool } from "@/features/mcp/io/query";

/** Call one MCP tool by hand and, if the result is useful, attach it to your next message as context. */
export function ToolRunner({ open, onClose, tools, onUse }: { open: boolean; onClose: () => void; tools?: typeof McpTools.infer; onUse: (c: Ctx) => void }) {
  const all = (tools ?? []).flatMap((s) => s.tools.map((t) => ({ id: `${s.server}.${t.name}`, server: s.server, ...t })));
  const [pick, setPick] = useState(""),
    [args, setArgs] = useState("{}"),
    [res, setRes] = useState<typeof McpResult.infer | null>(null),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  const tool = all.find((t) => t.id === pick) ?? all[0];
  const choose = (id: string) => {
    setPick(id);
    setRes(null);
    setErr("");
    const t = all.find((x) => x.id === id);
    setArgs(JSON.stringify(Object.fromEntries(Object.keys((t?.inputSchema as { properties?: object } | undefined)?.properties ?? {}).map((k) => [k, ""])), null, 2));
  };
  useEffect(() => {
    if (open && all.length && !pick) choose(all[0]!.id);
  }, [open, all.length]); // start from the first tool's argument skeleton
  const run = async () => {
    if (!tool) return;
    setBusy(true);
    setErr("");
    setRes(null);
    try {
      setRes(await callMcpTool({ server: tool.server, tool: tool.name, args: JSON.parse(args) }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Run a tool</DialogTitle>
          <DialogDescription>Call a tool from one of your MCP servers yourself. Its result can ride along with your next message.</DialogDescription>
        </DialogHeader>
        {!all.length ? (
          <p className="text-sm text-muted-foreground">
            No tools available.{" "}
            <Link to="/settings" className="underline">
              Add an MCP server in Settings
            </Link>
            .
          </p>
        ) : (
          <>
            <Field label="Tool">
              <NativeSelect className="h-9" value={tool?.id ?? ""} onChange={(e) => choose(e.target.value)}>
                {all.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.id}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {tool?.description && <p className="text-xs text-muted-foreground">{tool.description}</p>}
            <Field label="Arguments (JSON)">
              <Textarea className="font-mono text-xs" rows={5} value={args} onChange={(e) => setArgs(e.target.value)} />
            </Field>
            <div className="flex items-center gap-3">
              <Button disabled={busy} onClick={() => void run()}>
                {busy ? "Running…" : "Run"}
              </Button>
              {err && <span className="text-sm text-destructive">{err}</span>}
            </div>
            {res && <pre className={`max-h-56 overflow-auto text-xs ${res.isError ? "text-destructive" : ""}`}>{res.text || "(empty result)"}</pre>}
          </>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            disabled={!res || res.isError || !res.text}
            onClick={() => {
              onUse({ kind: "tool", label: tool!.id, text: res!.text });
              onClose();
            }}
          >
            Use in next message
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
