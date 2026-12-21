import { confirmAsk } from "@/shared/components/dialogs";
import { RowActions } from "@/shared/components/row-actions";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { SelectCell, SelectHead, SelectionBar, useSelection } from "@/shared/components/selection";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Err } from "@/shared/components/bits";
import { McpServerT } from "@/features/mcp/domain/schemas";
import { useMcpServers, useMcpTools, useSaveMcpServers } from "@/features/mcp/io/hooks";
import { ServerDialog } from "@/features/mcp/ui/server-dialog";

/** Settings → MCP: the Model Context Protocol servers the chat can use tools from. They are saved on the model server. */
export function McpSettings() {
  const cfg = useMcpServers(),
    tools = useMcpTools();
  const [editing, setEditing] = useState<McpServerT | "new" | null>(null);
  const save = useSaveMcpServers();
  const servers = cfg.data?.servers ?? [],
    put = (list: McpServerT[]) => save.mutate({ servers: list }),
    sel = useSelection(servers.filter((s) => s.transport !== "builtin").map((s) => s.id));
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>MCP servers</CardTitle>
            <CardDescription>
              Servers that give the chat tools (search, files, APIs). Stdio servers are programs the model server starts on its own machine, so only add ones you trust.
            </CardDescription>
          </div>
          <Button onClick={() => setEditing("new")}>
            <Plus /> Add server
          </Button>
        </div>
      </CardHeader>
      <CardContent className="grid gap-3">
        {!servers.length && <div className="py-8 text-center text-muted-foreground">No MCP servers yet.</div>}
        {!!servers.length && <SelectionBar sel={sel} what="servers" removeAll={(ids) => save.mutateAsync({ servers: servers.filter((s) => !ids.includes(s.id)) })} />}
        {!!servers.length && (
          <Table>
            <TableHeader>
              <TableRow>
                <SelectHead sel={sel} />
                <TableHead>Server</TableHead>
                <TableHead>Runs</TableHead>
                <TableHead className="w-full">Tools</TableHead>
                <TableHead>On</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {servers.map((s) => {
                const t = tools.data?.find((x) => x.server === s.id);
                return (
                  <TableRow key={s.id}>
                    <SelectCell sel={sel} id={s.id} disabled={s.transport === "builtin"} />
                    <TableCell className="whitespace-nowrap">
                      <div className="font-medium">{s.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">{s.id}</div>
                    </TableCell>
                    <TableCell className="max-w-48 truncate font-mono text-xs text-muted-foreground" title={s.transport === "stdio" ? `${s.command} ${(s.args ?? []).join(" ")}` : s.url}>
                      {s.transport === "builtin" ? "inside the model server" : s.transport === "stdio" ? `${s.command} ${(s.args ?? []).join(" ")}` : s.url}
                    </TableCell>
                    <TableCell>
                      {!s.enabled ? (
                        <span className="text-muted-foreground">off</span>
                      ) : tools.isFetching && !t ? (
                        <span className="text-muted-foreground">connecting…</span>
                      ) : t?.error ? (
                        <span className="text-sm text-destructive">{t.error}</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {t?.tools.map((x) => (
                            <Badge key={x.name} variant="outline" title={x.description}>
                              {x.name}
                            </Badge>
                          ))}
                          {t && !t.tools.length && <span className="text-muted-foreground">no tools</span>}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <input
                        type="checkbox"
                        aria-label={`Enable ${s.name}`}
                        className="size-4 accent-primary"
                        checked={s.enabled}
                        onChange={(e) => put(servers.map((x) => (x.id === s.id ? { ...x, enabled: e.target.checked } : x)))}
                      />
                    </TableCell>
                    <TableCell className="w-px">
                      {s.transport !== "builtin" && (
                        <RowActions>
                          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setEditing(s)}>
                            <Pencil /> Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-destructive hover:bg-destructive/15"
                            onClick={async () => (await confirmAsk(`Remove ${s.name}?`)) && put(servers.filter((x) => x.id !== s.id))}
                          >
                            <Trash2 /> Remove
                          </Button>
                        </RowActions>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        <Err m={save} />
        {cfg.error && <p className="text-sm text-destructive">{cfg.error.message}</p>}
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" disabled={tools.isFetching} onClick={() => void tools.refetch()}>
            {tools.isFetching ? "Connecting…" : "Reconnect and list tools"}
          </Button>
        </div>
      </CardContent>
      <ServerDialog
        target={editing}
        taken={servers.map((s) => s.id)}
        busy={save.isPending}
        onClose={() => setEditing(null)}
        onSave={(s) => {
          const list = servers.some((x) => x.id === s.id) ? servers.map((x) => (x.id === s.id ? s : x)) : [...servers, s];
          save.mutate({ servers: list }, { onSuccess: () => setEditing(null) });
        }}
        error={save.error?.message}
      />
    </Card>
  );
}
