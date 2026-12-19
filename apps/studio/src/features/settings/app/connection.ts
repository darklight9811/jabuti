import { type } from "arktype";
import { queryClient } from "@/shared/lib/query";
import { setServerUrl } from "@/shared/lib/server-url";
import { Health } from "../domain/health";

/** Check that the address is a jabuti model server, then keep it and forget what was cached from the old one. Returns the server's name. */
export const connect = async (url: string) => {
  const clean = url.trim().replace(/\/+$/, ""),
    out = Health(await (await fetch(`${clean}/health`)).json());
  if (out instanceof type.errors) throw new Error("that is not a jabuti model server");
  setServerUrl(clean);
  queryClient.clear();
  return out.name;
};
/** Forget everything this studio keeps in the browser (URL, name, chat settings) and go back to setup. */
export const emptyLocalData = () => {
  Object.keys(localStorage)
    .filter((k) => k.startsWith("jabuti"))
    .forEach((k) => localStorage.removeItem(k));
  queryClient.clear();
  location.assign("/");
};
