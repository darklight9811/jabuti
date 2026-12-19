import { Download, Share2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { CopyButton } from "@/shared/components/copy-button";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Textarea } from "@/shared/ui/textarea";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { mb } from "@/shared/lib/format";
import { Chunks } from "@/features/sharing/domain/schemas";
import { useChunks, useSavePeers, usePublish, useFetchRef } from "@/features/sharing/io/hooks";
import { fetchRef } from "@/features/sharing/io/query";
import { useServerState } from "@/features/workspace/io/hooks";
import { Models } from "@/features/models/domain/schemas";

/** The sharing half of the Models page: peers, what this node shares, and fetching by reference. */
export function Sharing() {
  const chunks = useChunks(),
    state = useServerState();
  const f = useFields({ peers: "", kind: "base", name: "", ref: "" }),
    [loaded, setLoaded] = useState(false);
  const savePeers = useSavePeers(),
    pub = usePublish(),
    fetchRef = useFetchRef();
  useEffect(() => {
    if (chunks.data && !loaded) {
      setLoaded(true);
      f.set((p) => ({ ...p, peers: chunks.data.peers.join("\n") }));
    }
  }, [chunks.data, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = state.data,
    names = f.v.kind === "base" ? d?.bases : f.v.kind === "adapter" ? d?.adapters.map((a) => a.name) : d?.workspace.sources.filter((s) => s.kind === "folder").map((s) => s.id);
  const name = names?.includes(f.v.name) ? f.v.name : (names?.[0] ?? "");
  const saved = chunks.data?.peers.join("\n") ?? "";
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-primary">Peers</CardTitle>
            <CardDescription>
              Other nodes to fetch from and share with. Everything is split into 1 MiB chunks addressed by sha256, and every fetched chunk is verified. Your address:{" "}
              <b className="break-all">{chunks.data?.self ?? "…"}</b>
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <Textarea rows={3} className="font-mono text-xs" placeholder={"http://host:3000\nhttp://other:3000"} {...f.bind("peers")} />
            <div className="flex items-center gap-3">
              <Button disabled={savePeers.isPending || f.v.peers.trim() === saved} onClick={() => savePeers.mutate({ peers: f.v.peers.split("\n") })}>
                Save peers
              </Button>
              <Err m={savePeers} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-primary">Get something shared with you</CardTitle>
            <CardDescription>Paste the reference a peer gave you. Models land in your list when the download finishes.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="flex gap-2">
              <Input className="font-mono text-xs" placeholder="sha256 reference" {...f.bind("ref")} />
              <Button disabled={!f.v.ref.trim() || fetchRef.isPending} onClick={() => fetchRef.mutate({ ref: f.v.ref.trim() }, { onSuccess: () => f.set((p) => ({ ...p, ref: "" })) })}>
                <Download /> Fetch
              </Button>
            </div>
            <Err m={fetchRef} />
            {chunks.data?.downloads.map((x) => (
              <div key={x.ref} className="grid gap-1 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs">{x.ref.slice(0, 16)}…</span>
                  <Badge variant="outline" className={x.status === "error" ? "text-destructive" : x.status === "done" ? "text-primary" : ""}>
                    {x.status}
                  </Badge>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary transition-all" style={{ width: `${x.total ? (x.done / x.total) * 100 : 0}%` }} />
                </div>
                <span className="text-xs text-muted-foreground">
                  {x.done}/{x.total} chunks · {mb(x.bytes)}
                  {x.error && <span className="text-destructive"> · {x.error}</span>}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      <section className="grid gap-2">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-sm font-semibold">
            Shared from this node <span className="font-normal text-muted-foreground">({chunks.data?.refs.length ?? 0})</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect className="h-8 w-auto" aria-label="What to share" {...f.bind("kind")}>
              <option value="base">base model</option>
              <option value="adapter">adapter</option>
              <option value="dataset">dataset</option>
            </NativeSelect>
            <NativeSelect className="h-8 w-auto" aria-label="Name" value={name} onChange={(e) => f.set((p) => ({ ...p, name: e.target.value }))}>
              {names?.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </NativeSelect>
            <Button size="sm" disabled={!name || pub.isPending} onClick={() => pub.mutate({ kind: f.v.kind, name })}>
              <Share2 /> Share
            </Button>
            <Err m={pub} />
          </div>
        </div>
        {!chunks.data?.refs.length && <div className="rounded-lg border border-dashed py-8 text-center text-muted-foreground">Nothing shared yet. Use Share on a model, or pick something above.</div>}
        {!!chunks.data?.refs.length && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Kind</TableHead>
                <TableHead className="w-full">Name</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead className="text-right">Chunks</TableHead>
                <TableHead>Seeders</TableHead>
                <TableHead>Reference</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {chunks.data.refs.map((r): ReactNode => (
                <TableRow key={r.ref}>
                  <TableCell>
                    <Badge variant="outline">{r.kind}</Badge>
                  </TableCell>
                  <TableCell className="font-medium">{r.name}</TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums">{mb(r.size)}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.chunks}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{r.seeders.length ? `${r.seeders.length} peer${r.seeders.length > 1 ? "s" : ""}` : "only you"}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <span className="font-mono text-xs text-muted-foreground">{r.ref.slice(0, 12)}…</span>
                    <CopyButton text={r.ref} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </div>
  );
}
