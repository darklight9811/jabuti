import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { Any, act } from "@/shared/lib/query";
import { Chunks, Ref } from "../domain/schemas";

/** Models and datasets appear in other lists once shared or fetched. */
const REFRESH = [["chunks"], ["models"], ["state"], ["runs"]];
export const chunksQuery = () => queryOptions({ queryKey: ["chunks"], queryFn: () => api(Chunks, "GET", "chunks"), refetchInterval: 2500 });
export const savePeers = act(Any, "PUT", "chunks/peers", REFRESH);
export const publish = act(Ref, "POST", "chunks/publish", REFRESH);
export const fetchRef = act(Any, "POST", "chunks/fetch", REFRESH);
