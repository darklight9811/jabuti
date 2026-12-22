import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Err } from "@/shared/components/bits";
import { usePreviewSynthetic } from "@/features/datasets/io/hooks";
import { Field } from "@/features/datasets/ui/import-panel";
import { CodeEditor } from "@/features/datasets/ui/code-editor";

export const SYNTHETIC_EXAMPLE = `// runs once per sample; return its text. row is the sample number: 0, 1, 2, ...
// faker (English) and fakerPT_BR are available
const name = faker.person.fullName();
return \`\${row + 1}. \${name} lives in \${faker.location.city()} and works as a \${faker.person.jobTitle()}.\`;`;

/** The code of a synthetic dataset and how many times it runs, with a way to see what it gives. */
export function SyntheticFields({ code, count, onCode, onCount }: { code: string; count: string; onCode: (v: string) => void; onCount: (v: string) => void }) {
  const preview = usePreviewSynthetic();
  return (
    <div className="grid gap-4">
      <Field label="JavaScript">
        <CodeEditor label="JavaScript" value={code} onChange={onCode} />
      </Field>
      <Field label="Runs (1 to 100000)">
        <Input type="number" min={1} max={100000} className="w-40" value={count} onChange={(e) => onCount(e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={preview.isPending} onClick={() => preview.mutate({ code })}>
          Try 3 runs
        </Button>
        <Err m={preview} />
      </div>
      {preview.data && <pre className="whitespace-pre-wrap">{preview.data.rows.join("\n---\n")}</pre>}
    </div>
  );
}
