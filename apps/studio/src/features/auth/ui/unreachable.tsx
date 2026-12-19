import { Loader2, RotateCw, ServerOff } from "lucide-react";
import { useEffect } from "react";
import { CopyButton } from "@/shared/components/copy-button";
import { Logo } from "@/shared/components/logo";
import { LanguageSelect } from "@/shared/i18n/language-select";
import { clearServerUrl, getServerUrl } from "@/shared/lib/server-url";
import { Button } from "@/shared/ui/button";

const START = "bun run serve";

/** The model server does not answer: say which address, what usually causes it and how to fix it. It keeps trying, so starting the server is enough. */
export function Unreachable({ why, busy, retry }: { why: string; busy: boolean; retry: () => void }) {
  useEffect(() => {
    const t = setInterval(retry, 4000);
    return () => clearInterval(t);
  }, [retry]);
  const url = getServerUrl() || location.origin;
  return (
    <div className="grid min-h-dvh place-items-center overflow-y-auto p-5 text-sm">
      <div className="grid w-full max-w-lg gap-4">
        <div className="flex items-center justify-center gap-3">
          <Logo className="size-9" />
          <span className="text-2xl font-bold tracking-tight">jabuti</span>
        </div>
        <div role="alert" className="grid gap-5 rounded-2xl border bg-card p-6">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-destructive/10 text-destructive">
              <ServerOff className="size-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-lg font-semibold">Cannot reach your model server</h1>
              <code translate="no" className="break-all text-muted-foreground">
                {url}
              </code>
            </div>
          </div>
          <ul className="grid list-disc gap-3 pl-5">
            <li>
              It may not be running. In the jabuti folder, start it with:
              <span className="mt-1 flex items-center justify-between gap-2 rounded-md bg-muted py-1 pr-1 pl-3">
                <code translate="no">{START}</code>
                <CopyButton text={START} />
              </span>
            </li>
            <li>The address may be wrong: choose another server below.</li>
            {url !== location.origin && (
              <li>
                It may not accept this page. Add this address to <code translate="no">JABUTI_ORIGINS</code> and restart it:
                <code translate="no" className="mt-1 block rounded-md bg-muted px-3 py-1.5 break-all">
                  {location.origin}
                </code>
              </li>
            )}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={retry} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <RotateCw />} Try again
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                clearServerUrl();
                location.assign("/");
              }}
            >
              Change server
            </Button>
            <span className="ml-auto text-xs text-muted-foreground">Retrying on its own</span>
          </div>
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">Technical details</summary>
            <p translate="no" className="mt-1 break-all">
              {why}
            </p>
          </details>
        </div>
        <div className="flex justify-center">
          <LanguageSelect />
        </div>
      </div>
    </div>
  );
}
