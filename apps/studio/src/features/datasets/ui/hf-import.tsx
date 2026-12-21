import { confirmAsk } from "@/shared/components/dialogs";
import { type } from "arktype";
import { Check, Loader2, Search } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { useState } from "react";
import { useFields } from "@/shared/lib/form";
import { HfHit } from "@/features/datasets/domain/schemas";
import { useHfInfo, useStartHfImport } from "@/features/datasets/io/hooks";
import { gb, hfLocalName } from "@/features/datasets/helpers/format";
import { hfImportRequest } from "@/features/datasets/app/hf-import";
import { Field } from "@/features/datasets/ui/import-panel";

/** Pick a split, a row limit and a name, then start the background copy. Big splits ask for confirmation first. */
export function HfImport({ pick }: { pick: HfHit }) {
  const info = useHfInfo(pick.id);
  const f = useFields({ name: hfLocalName(pick.id), split: "", rows: "", column: "" });
  const start = useStartHfImport();
  const [stream, setStream] = useState(true); // streaming first: nothing to download, no disk used
  const sp = info.data?.splits.find((x) => `${x.config}/${x.split}` === f.v.split) ?? info.data?.splits.find((x) => x.split === "train") ?? info.data?.splits[0];
  const rows = !stream && f.num("rows") > 0 ? Math.floor(f.num("rows")) : 0;
  const go = async () => {
    if (!sp) return;
    const req = hfImportRequest(pick, sp, { name: f.v.name, column: f.v.column, rows, stream });
    if (req.confirm && !(await confirmAsk(req.confirm))) return;
    start.mutate(req.body);
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-primary [&_svg]:size-4">
          <Search />
          Import {pick.id}
        </CardTitle>
        <CardDescription>
          {pick.license ? `Licence: ${pick.license}. It is saved with the dataset.` : "This dataset declares no licence. Treat it as not cleared for training until you have checked."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {info.isPending && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Reading the file list…
          </p>
        )}
        {info.error && <p className="text-sm text-destructive">{info.error.message}</p>}
        {info.data?.partial && (
          <p className="rounded-md bg-primary/5 p-3 text-sm">This dataset is very large: Hugging Face converted only its first part to the format used here, so only that part can be imported.</p>
        )}
        {sp && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">
                <Input {...f.bind("name")} />
              </Field>
              <Field label="Split">
                <NativeSelect className="h-9" value={`${sp.config}/${sp.split}`} onChange={(e) => f.set((p) => ({ ...p, split: e.target.value }))}>
                  {info.data!.splits.map((x) => (
                    <option key={`${x.config}/${x.split}`} value={`${x.config}/${x.split}`}>
                      {x.config}/{x.split} ({x.files.length} files, {gb(x.bytes)})
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              {!stream && (
                <Field label="Rows (empty copies all)">
                  <Input type="number" min={1} placeholder="all rows" {...f.bind("rows")} />
                </Field>
              )}
              <Field label="Text column (optional)">
                <Input placeholder="auto: text, else the first text column" {...f.bind("column")} />
                <span className="text-xs text-muted-foreground">{"Or a template over several: ### Instrução:\\n{question}\\n\\n### Resposta:\\n{answer}"}</span>
              </Field>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 accent-primary" checked={stream} onChange={(e) => setStream(e.target.checked)} />
              <span>
                Stream during training instead of copying
                <span className="block text-xs text-muted-foreground">
                  Saves disk space: rows are read from Hugging Face while the model trains, so every run needs a connection. Inspecting it shows only the beginning.
                </span>
              </span>
            </label>
            {!stream && (
              <p className="text-xs text-muted-foreground">
                Rows are packed into files of about 4 MB (shards), one document per paragraph block, so very large datasets stay fast to list and train on.
                {!rows && ` Copying everything downloads up to ${gb(sp.bytes)}.`}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={!f.v.name.trim() || start.isPending} onClick={go}>
                {start.isPending && <Loader2 className="animate-spin" />}
                {stream ? "Add dataset" : "Start import"}
              </Button>
              {start.error && <span className="text-sm text-destructive">{start.error.message}</span>}
              {start.data && (
                <span className="flex items-center gap-1.5 text-sm text-primary">
                  <Check className="size-4" />
                  {start.variables && (start.variables as { stream?: boolean }).stream
                    ? "Added. It is ready to use in a mixture."
                    : "Added to the import queue. Pick another dataset to queue more; progress is below."}
                </span>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
