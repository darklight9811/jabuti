import { useEffect, type ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { clearServerUrl } from "@/shared/lib/server-url";
import { queryClient } from "@/shared/lib/query";
import { useAuthStatus } from "@/features/auth/io/hooks";
import { SignIn } from "@/features/auth/ui/sign-in";

/** Its children only render once signed in to the model server. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { data, error } = useAuthStatus();
  useEffect(() => {
    const ended = () => void queryClient.invalidateQueries({ queryKey: ["auth", "status"] });
    window.addEventListener("jabuti-signed-out", ended);
    return () => window.removeEventListener("jabuti-signed-out", ended);
  }, []);
  if (data?.user) return children;
  if (data) return <SignIn register={!data.registered} />;
  return (
    <div className="p-6 text-sm text-muted-foreground">
      {error ? (
        <>
          Cannot reach the model server: {error.message}{" "}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              clearServerUrl();
              location.assign("/");
            }}
          >
            change server
          </Button>
        </>
      ) : (
        "loading…"
      )}
    </div>
  );
}
