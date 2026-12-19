import { useState } from "react";
import { Upload } from "lucide-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Err } from "@/shared/components/bits";
import { Field } from "@/shared/components/field";
import { exportToHub, hubTokenQuery, saveHubToken, type HubTarget } from "@/features/hub/io/query";

/** Send one dataset, model or tokenizer to a repository on Hugging Face. Private unless unchecked. */
export function ExportDialog({ target, onClose }: { target: HubTarget | null; onClose: () => void }) {
  const [repo, setRepo] = useState(""),
    [isPrivate, setPrivate] = useState(true),
    [token, setToken] = useState("");
  const saved = useQuery(hubTokenQuery(!!target)),
    save = useMutation(saveHubToken()),
    send = useMutation(exportToHub());
  const close = () => {
    send.reset();
    setRepo("");
    setPrivate(true);
    onClose();
  };
  const run = async () => {
    if (!target) return;
    if (token.trim()) {
      await save.mutateAsync({ token: token.trim() });
      setToken("");
    }
    send.mutate({ ...target, repo: repo.trim(), private: isPrivate });
  };
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Export {target?.name} to Hugging Face</DialogTitle>
          <DialogDescription>Uploads from the model server. You are notified when it finishes.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run().catch(() => {}); // the error shows below
          }}
        >
          <Field label="Repository (optional)" hint="name or owner/name. Empty uses the same name under your account.">
            <Input value={repo} placeholder={target?.name.replace(/[^\w.-]+/g, "-")} onChange={(e) => setRepo(e.target.value)} />
          </Field>
          <Field
            label="Access token"
            hint={saved.data?.keySet ? `One ending in ${saved.data.keyHint} is saved; fill this only to replace it.` : "Needs write access. It is saved on the model server."}
          >
            <Input type="password" autoComplete="off" value={token} placeholder="hf_…" onChange={(e) => setToken(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} /> Private repository
          </label>
          {send.data && (
            <p className="text-sm text-primary">
              Uploading to{" "}
              <a className="underline" href={send.data.url} target="_blank" rel="noreferrer">
                {send.data.repo}
              </a>
              .
            </p>
          )}
          <DialogFooter className="items-center">
            <Err m={save.error ? save : send} />
            <Button type="button" variant="ghost" onClick={close}>
              Close
            </Button>
            <Button type="submit" disabled={send.isPending || save.isPending || (!saved.data?.keySet && !token.trim())}>
              Export
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A table row's or page header's way into the dialog. */
export function ExportButton({ target, small }: { target: HubTarget; small?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={small ? "ghost" : "outline"} size={small ? "sm" : "default"} className={small ? "h-7 px-2" : ""} onClick={() => setOpen(true)}>
        <Upload /> Export
      </Button>
      <ExportDialog target={open ? target : null} onClose={() => setOpen(false)} />
    </>
  );
}
