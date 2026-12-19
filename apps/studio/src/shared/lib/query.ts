import { mutationOptions, QueryClient } from "@tanstack/react-query";
import { type } from "arktype";
import { api } from "./api";

export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 2000, retry: false } } });

/** What the model server answers when there is nothing to say but "done". */
export const Ok = type({ "ok?": "boolean" });
export const Any = type("unknown");

/** A validated server call as mutation options (a thunk, so each use gets fresh options); refreshes the listed query keys on success. */
export const act =
  <S extends type.Any>(schema: S, method: string, path: string | ((b: never) => string), refresh: string[][] = []) =>
  () =>
    mutationOptions({
      mutationFn: (body?: unknown) => api(schema, method, typeof path === "function" ? path(body as never) : path, body) as Promise<S["infer"]>,
      onSuccess: () => {
        refresh.forEach((queryKey) => void queryClient.invalidateQueries({ queryKey }));
      },
    });
