import { Link } from "@tanstack/react-router";
import { Check, FolderOpen } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { useFields } from "@/shared/lib/form";
import { MODALITIES } from "@/features/datasets/domain/schemas";
import { registerFolder } from "@/features/datasets/app/sources";
import { Field } from "@/features/datasets/ui/import-panel";

/** Point at a folder that already holds text files: no copying, it becomes a folder source as is. */
export function Register() {
  const f = useFields({ name: "", path: "", lic: "", mod: "text" }),
    [done, setDone] = useState("");
  const ok = !!f.v.name.trim() && !!f.v.path.trim();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-primary [&_svg]:size-4">
          <FolderOpen />
          Existing folder
        </CardTitle>
        <CardDescription>
          Register a folder on the model server's machine. Every file inside becomes one entry; nothing is copied. Images, audio and video are tokenized by the built-in image/patch, audio/mulaw and
          video/frames tokenizers (JPEG, MP3 and video need ffmpeg installed).
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input placeholder="my-folder" {...f.bind("name")} />
          </Field>
          <Field label="Licence">
            <Input placeholder="e.g. CC-BY-4.0" {...f.bind("lic")} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
          <Field label="Folder path">
            <Input placeholder="C:/data/corpus or /srv/corpus" {...f.bind("path")} />
          </Field>
          <Field label="Contains">
            <NativeSelect className="h-9" {...f.bind("mod")}>
              {MODALITIES.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            disabled={!ok}
            onClick={() => {
              setDone(registerFolder(f.v));
              f.set({ name: "", path: "", lic: "", mod: "text" });
            }}
          >
            Register
          </Button>
          {done && (
            <span className="flex items-center gap-2 text-sm text-primary">
              <Check className="size-4" />
              Added <b>{done}</b>.{" "}
              <Link to="/entries/$id" params={{ id: done }} className="underline">
                View entries
              </Link>
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
