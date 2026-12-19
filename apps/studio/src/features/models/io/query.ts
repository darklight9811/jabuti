import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { Any, act } from "@/shared/lib/query";
import { Started } from "@/features/datasets/domain/schemas";
import { Models, Quant, type Model } from "../domain/schemas";

const REFRESH = [["models"], ["state"], ["runs"], ["chunks"]];
export const modelsQuery = () => queryOptions({ queryKey: ["models"], queryFn: () => api(Models, "GET", "models"), refetchOnMount: "always" });

export const deleteModel = act(
  Any,
  "DELETE",
  (b: { m: Model }) => (b.m.kind === "base" ? `base?name=${encodeURIComponent(b.m.name)}` : `run?kind=${b.m.kind}&name=${encodeURIComponent(b.m.name)}`),
  REFRESH,
);
export const renameModel = act(Any, "POST", "model/rename", REFRESH);
export const importBase = act(Started, "POST", "import", [["hf-jobs"]]);
export const importAdapter = act(Any, "POST", "adapter/import", REFRESH);
export const quantize = act(Quant, "POST", "quantize", REFRESH);
export const mergeAdapter = act(Any, "POST", "adapter/merge", REFRESH);
