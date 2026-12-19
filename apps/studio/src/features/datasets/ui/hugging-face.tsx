import { type } from "arktype";
import { ExternalLink, Loader2, Search } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { Badge } from "@/shared/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { HfHit } from "@/features/datasets/domain/schemas";
import { useHfSearch } from "@/features/datasets/io/hooks";

/** Search public Hugging Face datasets and pick one. Listing is metadata only; the licence of each dataset decides what you may do with its text. `term` is the submitted search. */
export function HuggingFace({ term, onTerm, onPick }: { term: string; onTerm: (term: string) => void; onPick: (hit: HfHit) => void }) {
  const [q, setQ] = useState(term);
  const search = useHfSearch(term);
  const popular = !!search.data?.some((x) => x.runs);
  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-primary [&_svg]:size-4">
            <Search />
            Hugging Face datasets
          </CardTitle>
          <CardDescription>
            {term.trim()
              ? "Search results, most downloaded first."
              : popular
                ? "What jabuti users train on most. Search for anything else."
                : "The most downloaded datasets on Hugging Face. Search for anything else."}{" "}
            Only open datasets work: gated and private ones need an account.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              onTerm(q);
            }}
          >
            <Input placeholder="e.g. portuguese, wikipedia, instructions" value={q} onChange={(e) => setQ(e.target.value)} />
            <Button type="submit" disabled={search.isFetching}>
              {search.isFetching ? <Loader2 className="animate-spin" /> : <Search />}Search
            </Button>
          </form>
          {search.error && <p className="text-sm text-destructive">{search.error.message}</p>}
          {search.data && search.data.length === 0 && <p className="text-sm text-muted-foreground">Nothing found.</p>}
          {!!search.data?.length && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-full">Dataset</TableHead>
                  <TableHead>Licence</TableHead>
                  <TableHead>Language</TableHead>
                  <TableHead className="text-right">Downloads</TableHead>
                  {popular && <TableHead className="text-right whitespace-nowrap">jabuti runs</TableHead>}
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {search.data.map((x) => (
                  <TableRow key={x.id}>
                    <TableCell className="font-mono">
                      <a href={x.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                        {x.id}
                        <ExternalLink className="size-3" />
                      </a>
                    </TableCell>
                    <TableCell>
                      {x.license ? (
                        <Badge variant="outline">{x.license}</Badge>
                      ) : (
                        <Badge variant="outline" className="text-destructive">
                          unknown
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {x.languages.slice(0, 3).join(", ")}
                      {x.languages.length > 3 ? "…" : ""}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{x.downloads.toLocaleString()}</TableCell>
                    {popular && <TableCell className="text-right tabular-nums">{x.runs?.toLocaleString()}</TableCell>}
                    <TableCell className="w-px">
                      <Button size="sm" variant="ghost" className="h-7 px-2" disabled={x.gated} title={x.gated ? "Gated: needs an account" : undefined} onClick={() => onPick(x)}>
                        {x.gated ? "Gated" : "Use"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
