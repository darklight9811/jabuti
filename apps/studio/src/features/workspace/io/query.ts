import { queryOptions } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { Ok, act } from "@/shared/lib/query";
import { State } from "../domain/schemas";

export const stateQuery = () => queryOptions({ queryKey: ["state"], queryFn: () => api(State, "GET", "state") });
/** The workspace is one JSON file on the server. */
export const saveWorkspace = act(Ok, "PUT", "workspace", [["state"]]);
