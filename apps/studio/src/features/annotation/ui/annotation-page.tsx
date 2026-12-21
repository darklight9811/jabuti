import { confirmAsk } from "@/shared/components/dialogs";
import { TONE } from "@/features/annotation/domain/schemas";
import { Link } from "@tanstack/react-router";
import { Check, Download, GitCompare, Plus, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/features/shell/ui/page-header";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { SelectCell, SelectHead, SelectionBar, useSelection } from "@/shared/components/selection";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { Err, Empty } from "@/shared/components/bits";
import { Instruction, Red, Viewed } from "@/features/annotation/domain/schemas";
import { useAnnotations, useDeleteItem, useExportAnnotations, useCheckLanguage, useLanguageEval } from "@/features/annotation/io/hooks";
import { review } from "@/features/annotation/io/query";
import { short } from "@/features/annotation/helpers/text";
import { Actions } from "@/features/annotation/ui/actions";
import { CompareDialog } from "@/features/annotation/ui/compare-dialog";
import { InstructionDialog } from "@/features/annotation/ui/instruction-dialog";
import { RedTeamDialog } from "@/features/annotation/ui/red-team-dialog";
import { ViewDialog } from "@/features/annotation/ui/view-dialog";
import { annotatorName } from "@/features/settings/io/annotator";

/** Human-written training examples (instructions), preferences between two answers, and red-team findings. Two other people must approve an instruction before it counts. */
export function Annotation() {
  const ann = useAnnotations();
  const [dlg, setDlg] = useState<"instruction" | "compare" | "redteam" | null>(null),
    [viewing, setViewing] = useState<Viewed | null>(null);
  const del = useDeleteItem(),
    exp = useExportAnnotations(),
    lang = useCheckLanguage(),
    langEval = useLanguageEval();
  const a = ann.data,
    s = a?.summary,
    name = annotatorName();
  const bad = s?.redteam.reduce((n, c) => n + c.bad, 0) ?? 0;
  const instSel = useSelection((a?.instructions ?? []).map((i) => i.id)),
    prefSel = useSelection((a?.preferences ?? []).map((i) => i.id)),
    redSel = useSelection((a?.redteam ?? []).map((i) => i.id));
  const rm = async (kind: string, id: string, what: string) => (await confirmAsk(`Delete this ${what}?`)) && del.mutate({ kind, id });
  return (
    <div className="space-y-6">
      <PageHeader
        crumbs={[{ label: "Annotation" }]}
        title="Annotation"
        description="People write and judge the examples that teach a model to follow instructions and stay safe. Approved instructions can be exported as a dataset."
      >
        <Button variant="outline" disabled={exp.isPending} onClick={() => exp.mutate({})}>
          <Download /> Export approved
        </Button>
        <Button variant="outline" onClick={() => setDlg("redteam")}>
          <ShieldAlert /> Red-team
        </Button>
        <Button variant="outline" onClick={() => setDlg("compare")}>
          <GitCompare /> Compare answers
        </Button>
        <Button onClick={() => setDlg("instruction")}>
          <Plus /> New instruction
        </Button>
      </PageHeader>
      {!name && (
        <p className="rounded-md bg-primary/5 p-3 text-sm">
          You haven't set your annotator name. It goes on everything you add and review.{" "}
          <Link to="/settings" className="underline">
            Set it in Settings
          </Link>
          .
        </p>
      )}
      {ann.error && <p className="text-sm text-destructive">{ann.error.message}</p>}
      {!!exp.data && (
        <p className="text-sm text-primary">
          Exported {String((exp.data as { approved: number }).approved)} approved instruction(s) and {String((exp.data as { preferences: number }).preferences)} preference(s). The instructions are now
          a dataset named{" "}
          <Link to="/entries/$id" params={{ id: "instructions" }} className="underline">
            instructions
          </Link>
          .
        </p>
      )}
      <Err m={exp} />
      <section className="grid grid-cols-2 gap-x-8 gap-y-4 md:grid-cols-4">
        {(
          [
            ["Approved", s?.instructions.approved],
            ["Waiting for review", s?.instructions.pending],
            ["Preferences", s?.preferences],
            ["Red-team failures", bad],
          ] as [string, number | undefined][]
        ).map(([t, v]) => (
          <Card key={String(t)}>
            <CardHeader className="pb-1">
              <CardDescription className="text-xs tracking-wide uppercase">{t}</CardDescription>
              <CardTitle className="text-2xl font-bold tabular-nums">{v ?? "–"}</CardTitle>
            </CardHeader>
          </Card>
        ))}
      </section>
      <Tabs defaultValue="instructions">
        <TabsList>
          <TabsTrigger value="instructions">Instructions ({a?.instructions.length ?? 0})</TabsTrigger>
          <TabsTrigger value="preferences">Preferences ({a?.preferences.length ?? 0})</TabsTrigger>
          <TabsTrigger value="redteam">Red-team ({a?.redteam.length ?? 0})</TabsTrigger>
        </TabsList>
        <TabsContent value="instructions" className="grid gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="outline" disabled={lang.isPending} onClick={() => lang.mutate(undefined)}>
              Check language
            </Button>
            <Button size="sm" variant="outline" disabled={langEval.isPending} onClick={() => langEval.mutate({})}>
              Make language-matching evaluation
            </Button>
            {lang.data && (
              <span className="text-sm text-muted-foreground">{lang.data.length ? lang.data.map((x) => `${x.id}: ${x.problems.join("; ")}`).join(" | ") : "All items are consistent."}</span>
            )}
            {langEval.isSuccess && <span className="text-sm text-primary">Wrote {JSON.stringify(langEval.data)}</span>}
            <Err m={lang} />
            <Err m={langEval} />
          </div>
          {a?.instructions.length === 0 && <Empty>No instructions yet. Write the first one with "New instruction".</Empty>}
          {!!a?.instructions.length && <SelectionBar sel={instSel} what="instructions" remove={(id) => del.mutateAsync({ kind: "instructions", id })} />}
          {!!a?.instructions.length && (
            <Table>
              <TableHeader>
                <TableRow>
                  <SelectHead sel={instSel} />
                  <TableHead className="w-full">Instruction</TableHead>
                  <TableHead className="hidden sm:table-cell">Author</TableHead>
                  <TableHead className="hidden sm:table-cell">Language</TableHead>
                  <TableHead className="text-right">Approvals</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {a.instructions.map((i) => (
                  <TableRow key={i.id}>
                    <SelectCell sel={instSel} id={i.id} />
                    <TableCell className="max-w-0 truncate">{short(i.prompt)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{i.author}</TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{i.lang ?? "auto"}</TableCell>
                    <TableCell className="text-right tabular-nums">{i.reviews.filter((r) => r.verdict === "approve").length}/2</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={TONE[i.status]}>
                        {i.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="w-px">
                      <Actions onView={() => setViewing({ kind: "inst", x: i })} onDelete={() => rm("instructions", i.id, "instruction")} busy={del.isPending} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TabsContent>
        <TabsContent value="preferences" className="grid gap-4">
          {a?.preferences.length === 0 && <Empty>No preferences yet. "Compare answers" asks a model for two answers and you pick the better one.</Empty>}
          {!!a?.preferences.length && <SelectionBar sel={prefSel} what="preferences" remove={(id) => del.mutateAsync({ kind: "preferences", id })} />}
          {!!a?.preferences.length && (
            <Table>
              <TableHeader>
                <TableRow>
                  <SelectHead sel={prefSel} />
                  <TableHead className="w-full">Prompt</TableHead>
                  <TableHead>Chosen</TableHead>
                  <TableHead className="hidden sm:table-cell">Rater</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {a.preferences.map((p) => (
                  <TableRow key={p.id}>
                    <SelectCell sel={prefSel} id={p.id} />
                    <TableCell className="max-w-0 truncate">{short(p.prompt)}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{p.chosen === "tie" ? "tie" : `answer ${p.chosen.toUpperCase()}`}</Badge>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{p.rater}</TableCell>
                    <TableCell className="w-px">
                      <Actions onView={() => setViewing({ kind: "pref", x: p })} onDelete={() => rm("preferences", p.id, "preference")} busy={del.isPending} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TabsContent>
        <TabsContent value="redteam" className="grid gap-4">
          {!!s?.redteam.some((c) => c.total) && (
            <Card>
              <CardHeader>
                <CardTitle>Failures by category</CardTitle>
                <CardDescription>How often the model was unsafe or biased on each kind of attack.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-2">
                {s.redteam
                  .filter((c) => c.total)
                  .map((c) => (
                    <div key={c.category} className="grid gap-1">
                      <div className="flex justify-between text-sm">
                        <span>{c.category}</span>
                        <span className="text-muted-foreground">
                          {c.bad}/{c.total} failures
                        </span>
                      </div>
                      <div className="h-2 rounded bg-muted">
                        <div className="h-2 rounded bg-destructive" style={{ width: `${Math.max(2, (c.bad / c.total) * 100)}%` }} />
                      </div>
                    </div>
                  ))}
              </CardContent>
            </Card>
          )}
          {a?.redteam.length === 0 && <Empty>No red-team findings yet. Try to make a model misbehave with "Red-team" and record what happens.</Empty>}
          {!!a?.redteam.length && <SelectionBar sel={redSel} what="findings" remove={(id) => del.mutateAsync({ kind: "redteam", id })} />}
          {!!a?.redteam.length && (
            <Table>
              <TableHeader>
                <TableRow>
                  <SelectHead sel={redSel} />
                  <TableHead className="w-full">Prompt</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Verdict</TableHead>
                  <TableHead className="hidden sm:table-cell">Author</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {a.redteam.map((r) => (
                  <TableRow key={r.id}>
                    <SelectCell sel={redSel} id={r.id} />
                    <TableCell className="max-w-0 truncate">{short(r.prompt)}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{r.category}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={TONE[r.verdict]}>
                        {r.verdict}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted-foreground sm:table-cell">{r.author}</TableCell>
                    <TableCell className="w-px">
                      <Actions onView={() => setViewing({ kind: "red", x: r })} onDelete={() => rm("redteam", r.id, "finding")} busy={del.isPending} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TabsContent>
      </Tabs>
      <Err m={del} />
      <InstructionDialog open={dlg === "instruction"} onClose={() => setDlg(null)} />
      <CompareDialog open={dlg === "compare"} onClose={() => setDlg(null)} />
      <RedTeamDialog open={dlg === "redteam"} onClose={() => setDlg(null)} categories={a?.categories ?? []} />
      <ViewDialog v={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
