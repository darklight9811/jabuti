import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Panel } from "@/features/settings/ui/panel";
import { useScanText } from "@/features/governance/io/hooks";

export function PiiTest() {
  const f = useFields({ text: "Ligue para (11) 91234-5678 ou escreva a maria@exemplo.com.br, CPF 529.982.247-25" });
  const scan = useScanText();
  return (
    <Panel title="Try the PII filter" note="See what would be found and masked in a piece of text.">
      <Textarea rows={3} {...f.bind("text")} />
      <div className="flex items-center gap-3">
        <Button variant="outline" disabled={scan.isPending} onClick={() => scan.mutate({ text: f.v.text })}>
          Test filter
        </Button>
        <Err m={scan} />
      </div>
      {scan.data && (
        <pre>
          {scan.data.findings.map((x) => `${x.kind}: ${x.text}`).join("\n") || "nothing found"}
          {"\n→ "}
          {scan.data.redacted}
        </pre>
      )}
    </Panel>
  );
}
