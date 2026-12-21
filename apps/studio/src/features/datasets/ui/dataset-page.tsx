import { useNavigate } from "@tanstack/react-router";
import { Badge } from "@/shared/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { PageHeader } from "@/features/shell/ui/page-header";
import { useDatasets } from "@/features/datasets/io/hooks";
import { datasetSize, exportable, hfId, hfUrl } from "@/features/datasets/helpers/format";
import { EntryList } from "@/features/datasets/ui/entry-list-page";
import { SourceSettings } from "@/features/datasets/ui/source-config";
import { HfMenu } from "@/features/datasets/ui/hf-menu";
import { HfAbout } from "@/features/datasets/ui/hf-about";
import { HfMark } from "@/features/datasets/ui/hf-mark";
import { ExportButton } from "@/features/hub/ui/export-dialog";

/** One dataset: what it is on top, then its data (the entries) and its settings in tabs. */
export function DatasetPage({ id }: { id: string }) {
  const { data, isSuccess } = useDatasets(),
    d = data?.find((x) => x.id === id),
    go = useNavigate();
  const facts =
    d &&
    [
      `${d.modality} ${d.kind}`,
      d.entries != null && `${d.entries.toLocaleString()} ${d.entries === 1 ? "entry" : "entries"}`,
      d.bytes != null && datasetSize(d.bytes),
      d.license ?? "no licence",
    ].filter(Boolean);
  return (
    <div className="space-y-6">
      <PageHeader
        crumbs={[{ label: "Datasets", to: "/entries" }, { label: id }]}
        title={
          <>
            {id}
            {d && <HfMark kind={d.kind} origin={d.origin} />}
            {d && hfId(d.origin) && <HfMenu id={id} streamed={d.kind === "huggingface"} license={d.license} />}
          </>
        }
        description={
          d ? (
            <>
              {facts!.join(" · ")}
              {d.origin && (
                <span className="block truncate">
                  From{" "}
                  {hfUrl(d.origin) ? (
                    <a href={hfUrl(d.origin)} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
                      {d.origin}
                    </a>
                  ) : (
                    d.origin
                  )}
                </span>
              )}
              {(d.dedup || !d.license) && (
                <span className="mt-1 flex flex-wrap gap-1">
                  {d.dedup && <Badge variant="outline">dedup</Badge>}
                  {!d.license && <Badge variant="outline">no licence: the release gate blocks training on it</Badge>}
                </span>
              )}
            </>
          ) : isSuccess ? (
            "This dataset does not exist (any more)."
          ) : undefined
        }
      >
        {d && exportable(d) && <ExportButton target={{ kind: "dataset", name: id }} />}
      </PageHeader>
      {d && (
        <Tabs defaultValue={d.entries === null ? (hfId(d.origin) ? "about" : "settings") : "data"}>
          <TabsList>
            {d.entries !== null && <TabsTrigger value="data">Data</TabsTrigger>}
            {hfId(d.origin) && <TabsTrigger value="about">About</TabsTrigger>}
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>
          {d.entries !== null && (
            <TabsContent value="data">
              <EntryList id={id} />
            </TabsContent>
          )}
          {hfId(d.origin) && (
            <TabsContent value="about" className="max-w-3xl">
              <HfAbout id={id} dataset={hfId(d.origin)!} streamed={d.kind === "huggingface"} />
            </TabsContent>
          )}
          <TabsContent value="settings" className="max-w-3xl">
            <SourceSettings id={id} onRemoved={() => void go({ to: "/entries" })} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
