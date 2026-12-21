import { useMutation, useQuery } from "@tanstack/react-query";
import { type } from "arktype";
import { api } from "@/shared/lib/api";
import { setToken } from "@/shared/lib/server-url";
import { act, Ok, queryClient } from "@/shared/lib/query";

const User = type({ name: "string", role: "'owner' | 'member'" });
const Status = type({ registered: "boolean", user: User.or("null") });
const Session = type({ token: "string", user: User });
export type Credentials = { name: string; password: string; shareStats?: boolean };

export const useAuthStatus = (enabled = true) => useQuery({ enabled, queryKey: ["auth", "status"], queryFn: () => api(Status, "GET", "auth/status"), staleTime: Infinity });

/** Sign in, or with `register` create the owner account; either way the session is kept. */
export const useSignIn = (register: boolean) =>
  useMutation({
    mutationFn: (body: Credentials) => api(Session, "POST", `auth/${register ? "register" : "login"}`, body),
    onSuccess: (s) => {
      setToken(s.token);
      void queryClient.resetQueries();
    },
  });
export const signOut = async () => {
  await api(Ok, "POST", "auth/logout", {}).catch(() => {}); // the browser forgets the token even if the server is gone
  setToken("");
  await queryClient.invalidateQueries({ queryKey: ["auth", "status"] }); // first, so the pages unmount and stop asking
  queryClient.removeQueries({ predicate: (q) => q.queryKey.join() !== "auth,status" });
};

export const useUsers = (enabled: boolean) => useQuery({ queryKey: ["auth", "users"], queryFn: () => api(User.array(), "GET", "auth/users"), enabled });
export const useAddUser = () => useMutation(act(type({ user: User }), "POST", "auth/register", [["auth", "users"]])());
export const useRemoveUser = () => useMutation(act(Ok, "POST", "auth/remove", [["auth", "users"]])());

export const useChangePassword = () => useMutation(act(Ok, "POST", "auth/password")());
const Token = type({ "token?": "string", "ok?": "boolean" });
/** An empty body makes a token for scripts (shown once); revoke: true ends them all. */
export const useScriptToken = () => useMutation(act(Token, "POST", "auth/token")());
const Share = type({ share: "boolean" });
export const useShareStats = () => useQuery({ queryKey: ["auth", "share-stats"], queryFn: () => api(Share, "GET", "auth/share-stats") });
export const useSetShareStats = () => useMutation(act(Share, "POST", "auth/share-stats", [["auth", "share-stats"]])());
const JoinKey = type({ key: "string", fixed: "boolean", "address?": "string" });
export const useJoinKey = () => useQuery({ queryKey: ["auth", "join-key"], queryFn: () => api(JoinKey, "GET", "auth/join-key") });
export const useNewJoinKey = () => useMutation(act(JoinKey, "POST", "auth/join-key", [["auth", "join-key"]])());

const Check = type({
  id: "string",
  status: "'ok' | 'problem' | 'unknown'",
  title: "string",
  detail: "string",
  "fix?": { id: "string", label: "string" },
  "manual?": "string",
});
const Reach = type({ checks: Check.array(), "url?": "string", ok: "boolean", warning: "string" });
/** Can machines on the internet reach this server? Asks the router and the firewall, so it takes a moment. */
export const useReach = () => useQuery({ queryKey: ["reach"], queryFn: () => api(Reach, "GET", "reach"), staleTime: 0, refetchOnWindowFocus: false });
export const useReachFix = () => useMutation(act(Reach, "POST", "reach/fix", [["reach"]])());
