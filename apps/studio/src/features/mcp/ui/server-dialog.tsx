import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Textarea } from "@/shared/ui/textarea";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { McpServerT } from "@/features/mcp/domain/schemas";
import { lines, pairs, show, blank } from "@/features/mcp/helpers/server-form";

export function ServerDialog({
  target,
  taken,
  busy,
  error,
  onClose,
  onSave,
}: {
  target: McpServerT | "new" | null;
  taken: string[];
  busy: boolean;
  error?: string;
  onClose: () => void;
  onSave: (s: McpServerT) => void;
}) {
  const f = useFields(blank),
    [seen, setSeen] = useState<unknown>(null);
  if (target !== seen) {
    // load the form when the dialog opens for a different server
    setSeen(target);
    const s = target && target !== "new" ? target : null;
    f.set(
      s
        ? { id: s.id, name: s.name, transport: s.transport, command: s.command ?? "", args: (s.args ?? []).join("\n"), env: show(s.env, "="), url: s.url ?? "", headers: show(s.headers, ": ") }
        : blank,
    );
  }
  const isNew = target === "new",
    http = f.v.transport === "http",
    id = f.v.id.trim();
  const ok = /^[\w-]{1,40}$/.test(id) && (isNew ? !taken.includes(id) : true) && (http ? /^https?:\/\//.test(f.v.url.trim()) : !!f.v.command.trim());
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{isNew ? "Add an MCP server" : "Edit MCP server"}</DialogTitle>
          <DialogDescription>Saved on the model server. Secrets in env or headers are hidden after saving, and ••• keeps the stored value.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Id" hint="Letters, digits, - and _">
            <Input disabled={!isNew} placeholder="files" {...f.bind("id")} />
          </Field>
          <Field label="Name">
            <Input placeholder="Files" {...f.bind("name")} />
          </Field>
          <Field label="Kind">
            <NativeSelect className="h-9" {...f.bind("transport")}>
              <option value="stdio">stdio (a command)</option>
              <option value="http">http (a URL)</option>
            </NativeSelect>
          </Field>
        </div>
        {!http ? (
          <>
            <Field label="Command">
              <Input className="font-mono" placeholder="npx" {...f.bind("command")} />
            </Field>
            <Field label="Arguments" hint="One per line.">
              <Textarea className="font-mono" rows={3} placeholder={"-y\n@modelcontextprotocol/server-filesystem\nC:/data"} {...f.bind("args")} />
            </Field>
            <Field label="Environment" hint="KEY=value, one per line.">
              <Textarea className="font-mono" rows={2} {...f.bind("env")} />
            </Field>
          </>
        ) : (
          <>
            <Field label="URL">
              <Input className="font-mono" placeholder="https://example.com/mcp" {...f.bind("url")} />
            </Field>
            <Field label="Headers" hint="Name: value, one per line, for example Authorization.">
              <Textarea className="font-mono" rows={2} {...f.bind("headers")} />
            </Field>
          </>
        )}
        <DialogFooter className="items-center">
          {error && <span className="text-sm text-destructive">{error}</span>}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!ok || busy}
            onClick={() =>
              onSave({
                id,
                name: f.v.name.trim() || id,
                enabled: true,
                transport: http ? "http" : "stdio",
                ...(http ? { url: f.v.url.trim(), headers: pairs(f.v.headers, ":") } : { command: f.v.command.trim(), args: lines(f.v.args), env: pairs(f.v.env, "=") }),
              })
            }
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
