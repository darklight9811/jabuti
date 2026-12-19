import { useCallback, useEffect, useState, type ReactNode } from "react";
import { queryClient } from "@/shared/lib/query";
import { useAuthStatus } from "@/features/auth/io/hooks";
import { SignIn } from "@/features/auth/ui/sign-in";
import { Unreachable } from "@/features/auth/ui/unreachable";

/** Its children only render once signed in to the model server. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { data, error, isFetching, refetch } = useAuthStatus();
  // a new try clears the error while it runs: keep the last one, so the page does not flash back to "loading"
  const [why, setWhy] = useState("");
  if (error && error.message !== why) setWhy(error.message);
  const retry = useCallback(() => void refetch(), [refetch]);
  useEffect(() => {
    const ended = () => void queryClient.invalidateQueries({ queryKey: ["auth", "status"] });
    window.addEventListener("jabuti-signed-out", ended);
    return () => window.removeEventListener("jabuti-signed-out", ended);
  }, []);
  if (data?.user) return children;
  if (data) return <SignIn register={!data.registered} />;
  return why ? <Unreachable why={why} busy={isFetching} retry={retry} /> : <div className="p-6 text-sm text-muted-foreground">loading…</div>;
}
