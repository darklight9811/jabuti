import { useQuery } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Any } from "../lib/schemas";
import { mcpServersQuery, mcpToolsQuery, type McpServerT } from "../lib/mcp";
import { Err, useAct, useFields } from "../lib/ui";

const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="grid gap-1.5"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
const lines = (v: string) => v.split("\n").map((x) => x.trim()).filter(Boolean);
const pairs = (v: string, sep: string) => Object.fromEntries(lines(v).map((l) => { const i = l.indexOf(sep); return i < 0 ? [l, ""] : [l.slice(0, i).trim(), l.slice(i + sep.length).trim()]; }));
const show = (o: Record<string, string> | undefined, sep: string) => Object.entries(o ?? {}).map(([k, v]) => `${k}${sep}${v}`).join("\n");
const blank = { id: "", name: "", transport: "stdio", command: "", args: "", env: "", url: "", headers: "" };

/** Settings → MCP: the Model Context Protocol servers the chat can use tools from. They are saved on the model server. */
export function McpSettings() {
  const cfg = useQuery(mcpServersQuery()), tools = useQuery(mcpToolsQuery());
  const [editing, setEditing] = useState<McpServerT | "new" | null>(null);
  const save = useAct(Any, "PUT", "settings/mcp", [["mcp"], ["mcp-tools"]]);
  const servers = cfg.data?.servers ?? [], put = (list: McpServerT[]) => save.mutate({ servers: list });
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><CardTitle className="text-primary">MCP servers</CardTitle><CardDescription>Servers that give the chat tools (search, files, APIs). Stdio servers are programs the model server starts on its own machine, so only add ones you trust.</CardDescription></div>
          <Button onClick={() => setEditing("new")}><Plus /> Add server</Button>
        </div>
      </CardHeader>
      <CardContent className="grid gap-3">
        {!servers.length && <div className="rounded-lg border border-dashed py-8 text-center text-muted-foreground">No MCP servers yet.</div>}
        {!!servers.length && (
          <Table>
            <TableHeader><TableRow><TableHead>Server</TableHead><TableHead>Runs</TableHead><TableHead className="w-full">Tools</TableHead><TableHead>On</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>{servers.map((s) => {
              const t = tools.data?.find((x) => x.server === s.id);
              return (
                <TableRow key={s.id}>
                  <TableCell className="whitespace-nowrap"><div className="font-medium">{s.name}</div><div className="font-mono text-xs text-muted-foreground">{s.id}</div></TableCell>
                  <TableCell className="max-w-48 truncate font-mono text-xs text-muted-foreground" title={s.transport === "stdio" ? `${s.command} ${(s.args ?? []).join(" ")}` : s.url}>{s.transport === "stdio" ? `${s.command} ${(s.args ?? []).join(" ")}` : s.url}</TableCell>
                  <TableCell>{!s.enabled ? <span className="text-muted-foreground">off</span> : tools.isFetching && !t ? <span className="text-muted-foreground">connecting…</span> : t?.error ? <span className="text-sm text-destructive">{t.error}</span> : <div className="flex flex-wrap gap-1">{t?.tools.map((x) => <Badge key={x.name} variant="outline" title={x.description}>{x.name}</Badge>)}{t && !t.tools.length && <span className="text-muted-foreground">no tools</span>}</div>}</TableCell>
                  <TableCell><input type="checkbox" aria-label={`Enable ${s.name}`} className="size-4 accent-primary" checked={s.enabled} onChange={(e) => put(servers.map((x) => (x.id === s.id ? { ...x, enabled: e.target.checked } : x)))} /></TableCell>
                  <TableCell className="w-px"><div className="flex items-center justify-end gap-1">
                    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setEditing(s)}><Pencil /> Edit</Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:bg-destructive/15" onClick={() => confirm(`Remove ${s.name}?`) && put(servers.filter((x) => x.id !== s.id))}><Trash2 /> Remove</Button>
                  </div></TableCell>
                </TableRow>
              );
            })}</TableBody>
          </Table>
        )}
        <Err m={save} />{cfg.error && <p className="text-sm text-destructive">{cfg.error.message}</p>}
        <div className="flex items-center gap-3"><Button variant="outline" size="sm" disabled={tools.isFetching} onClick={() => void tools.refetch()}>{tools.isFetching ? "Connecting…" : "Reconnect and list tools"}</Button></div>
      </CardContent>
      <ServerDialog target={editing} taken={servers.map((s) => s.id)} busy={save.isPending} onClose={() => setEditing(null)} onSave={(s) => { const list = servers.some((x) => x.id === s.id) ? servers.map((x) => (x.id === s.id ? s : x)) : [...servers, s]; save.mutate({ servers: list }, { onSuccess: () => setEditing(null) }); }} error={save.error?.message} />
    </Card>
  );
}

function ServerDialog({ target, taken, busy, error, onClose, onSave }: { target: McpServerT | "new" | null; taken: string[]; busy: boolean; error?: string; onClose: () => void; onSave: (s: McpServerT) => void }) {
  const f = useFields(blank), [seen, setSeen] = useState<unknown>(null);
  if (target !== seen) { // load the form when the dialog opens for a different server
    setSeen(target);
    const s = target && target !== "new" ? target : null;
    f.set(s ? { id: s.id, name: s.name, transport: s.transport, command: s.command ?? "", args: (s.args ?? []).join("\n"), env: show(s.env, "="), url: s.url ?? "", headers: show(s.headers, ": ") } : blank);
  }
  const isNew = target === "new", http = f.v.transport === "http", id = f.v.id.trim();
  const ok = /^[\w-]{1,40}$/.test(id) && (isNew ? !taken.includes(id) : true) && (http ? /^https?:\/\//.test(f.v.url.trim()) : !!f.v.command.trim());
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>{isNew ? "Add an MCP server" : "Edit MCP server"}</DialogTitle><DialogDescription>Saved on the model server. Secrets in env or headers are hidden after saving, and ••• keeps the stored value.</DialogDescription></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Id" hint="Letters, digits, - and _"><Input disabled={!isNew} placeholder="files" {...f.bind("id")} /></Field>
          <Field label="Name"><Input placeholder="Files" {...f.bind("name")} /></Field>
          <Field label="Kind"><NativeSelect className="h-9" {...f.bind("transport")}><option value="stdio">stdio (a command)</option><option value="http">http (a URL)</option></NativeSelect></Field>
        </div>
        {!http ? (
          <>
            <Field label="Command"><Input className="font-mono" placeholder="npx" {...f.bind("command")} /></Field>
            <Field label="Arguments" hint="One per line."><Textarea className="font-mono" rows={3} placeholder={"-y\n@modelcontextprotocol/server-filesystem\nC:/data"} {...f.bind("args")} /></Field>
            <Field label="Environment" hint="KEY=value, one per line."><Textarea className="font-mono" rows={2} {...f.bind("env")} /></Field>
          </>
        ) : (
          <>
            <Field label="URL"><Input className="font-mono" placeholder="https://example.com/mcp" {...f.bind("url")} /></Field>
            <Field label="Headers" hint="Name: value, one per line, for example Authorization."><Textarea className="font-mono" rows={2} {...f.bind("headers")} /></Field>
          </>
        )}
        <DialogFooter className="items-center">{error && <span className="text-sm text-destructive">{error}</span>}<Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!ok || busy} onClick={() => onSave({ id, name: f.v.name.trim() || id, enabled: true, transport: http ? "http" : "stdio", ...(http ? { url: f.v.url.trim(), headers: pairs(f.v.headers, ":") } : { command: f.v.command.trim(), args: lines(f.v.args), env: pairs(f.v.env, "=") }) })}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
