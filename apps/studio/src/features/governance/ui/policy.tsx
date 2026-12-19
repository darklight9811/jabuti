import { Check } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { Err } from "@/shared/components/bits";
import { useFields } from "@/shared/lib/form";
import { Field } from "@/shared/components/field";
import { Panel } from "@/features/settings/ui/panel";
import { usePolicy, useSavePolicy } from "@/features/governance/io/hooks";
import { list } from "@/features/governance/helpers/list";

/** Allow-lists for licences and origins, and what to do with personal data. Enforced by the server when a job starts. */
export function Policy() {
  const gov = usePolicy();
  const f = useFields({ lic: "", org: "", pii: "redact" });
  const p = gov.data?.policy;
  useEffect(() => {
    if (p) f.set({ lic: p.allowedLicenses.join(", "), org: p.allowedOrigins.join(", "), pii: p.pii });
  }, [p]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useSavePolicy();
  return (
    <Panel title="Data policy" note="Jobs refuse datasets outside these allow-lists (empty means not configured). Personal data is handled when samples are read, on workers too.">
      <Field label="Allowed licences" hint="Comma separated.">
        <Input placeholder="CC0, CC-BY-4.0" {...f.bind("lic")} />
      </Field>
      <Field label="Allowed origins" hint="Comma separated.">
        <Input placeholder="gov.br, wikipedia.org" {...f.bind("org")} />
      </Field>
      <Field label="Personal data (PII)" hint="Redact masks e-mails, phone numbers and CPF; drop removes the whole sample.">
        <NativeSelect className="h-9" {...f.bind("pii")}>
          <option>redact</option>
          <option>drop</option>
          <option>off</option>
        </NativeSelect>
      </Field>
      <div className="flex items-center gap-3">
        <Button disabled={save.isPending} onClick={() => save.mutate({ allowedLicenses: list(f.v.lic), allowedOrigins: list(f.v.org), pii: f.v.pii })}>
          Save policy
        </Button>
        {save.isSuccess && (
          <span className="flex items-center gap-1.5 text-sm text-primary">
            <Check className="size-4" />
            Saved
          </span>
        )}
        <Err m={save} />
      </div>
    </Panel>
  );
}
