import { queryCollectionOptions } from "@tanstack/query-db-collection";
import { createCollection } from "@tanstack/react-db";
import { api } from "@/shared/lib/api";
import { Ok, queryClient } from "@/shared/lib/query";
import { State, type Mixture, type Source, type Workspace } from "../domain/schemas";

/** Every write reads the server's copy of the workspace, applies the change and PUTs it back. */
const fresh = () => api(State, "GET", "state");
const edit = async (fn: (w: Workspace) => void) => {
  const { workspace } = await fresh(); // always the server's copy, never the query cache
  fn(workspace);
  await api(Ok, "PUT", "workspace", workspace);
  await Promise.all([sources.utils.refetch(), mixtures.utils.refetch(), queryClient.invalidateQueries({ queryKey: ["state"], exact: true })]); // handlers must settle on confirmed data
};

export const sources = createCollection(
  queryCollectionOptions<Source>({
    queryClient,
    queryKey: ["state", "sources"],
    getKey: (s) => s.id,
    queryFn: async () => (await fresh()).workspace.sources,
    onInsert: async ({ transaction }) =>
      edit((w) => {
        w.sources.push(...transaction.mutations.map((m) => m.modified));
      }),
    onUpdate: async ({ transaction }) =>
      edit((w) => {
        for (const m of transaction.mutations) w.sources = w.sources.map((s) => (s.id === m.key ? { ...s, ...m.changes } : s));
      }),
    onDelete: async ({ transaction }) =>
      edit((w) => {
        for (const m of transaction.mutations) {
          w.sources = w.sources.filter((s) => s.id !== m.key);
          w.mixtures.forEach((x) => (x.entries = x.entries.filter((e) => !("source" in e) || e.source !== m.key)));
        }
      }),
  }),
);

export const mixtures = createCollection(
  queryCollectionOptions<Mixture>({
    queryClient,
    queryKey: ["state", "mixtures"],
    getKey: (m) => m.id,
    queryFn: async () => (await fresh()).workspace.mixtures,
    onInsert: async ({ transaction }) =>
      edit((w) => {
        w.mixtures.push(...transaction.mutations.map((m) => m.modified));
      }),
    onUpdate: async ({ transaction }) =>
      edit((w) => {
        for (const m of transaction.mutations) w.mixtures = w.mixtures.map((x) => (x.id === m.key ? { ...x, ...m.changes } : x));
      }),
    onDelete: async ({ transaction }) =>
      edit((w) => {
        const gone = new Set(transaction.mutations.map((m) => m.key));
        w.mixtures = w.mixtures.filter((x) => !gone.has(x.id));
        w.mixtures.forEach((x) => (x.entries = x.entries.filter((e) => !("mixture" in e) || !gone.has(e.mixture)))); // a mixture inside another goes from it too
      }),
  }),
);
