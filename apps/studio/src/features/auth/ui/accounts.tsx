import { confirmAsk } from "@/shared/components/dialogs";
import { CommunityLink } from "@/shared/components/community-link";
import { CircleAlert, CircleCheck, CircleHelp, LogOut, RefreshCw, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Err } from "@/shared/components/bits";
import { Field } from "@/shared/components/field";
import { Panel } from "@/features/settings/ui/panel";
import { CopyButton } from "@/shared/components/copy-button";
import {
  signOut,
  useAddUser,
  useAuthStatus,
  useChangePassword,
  useJoinKey,
  useNewJoinKey,
  useRemoveUser,
  useSetShareStats,
  useShareStats,
  useUsers,
  useScriptToken,
  useReach,
  useReachFix,
} from "@/features/auth/io/hooks";

function Members() {
  const users = useUsers(true),
    add = useAddUser(),
    remove = useRemoveUser();
  const [name, setName] = useState(""),
    [password, setPassword] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    add.mutate(
      { name, password },
      {
        onSuccess: () => {
          setName("");
          setPassword("");
        },
      },
    );
  };
  return (
    <Panel title="Accounts" note="Only you, the owner, can add or remove accounts. Members can use everything else.">
      <ul className="grid gap-1">
        {users.data?.map((u) => (
          <li key={u.name} className="flex items-center gap-2 text-sm">
            <span className="flex-1">
              {u.name} <span className="text-muted-foreground">({u.role})</span>
            </span>
            {u.role !== "owner" && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Remove ${u.name}`}
                disabled={remove.isPending}
                onClick={async () => (await confirmAsk(`Remove ${u.name}? They are signed out everywhere.`)) && remove.mutate({ name: u.name })}
              >
                <Trash2 />
              </Button>
            )}
          </li>
        ))}
      </ul>
      <form className="grid gap-3" onSubmit={submit}>
        <Field label="Name">
          <Input value={name} autoComplete="off" required maxLength={64} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Password" hint="At least 8 characters.">
          <Input type="password" value={password} autoComplete="new-password" required minLength={8} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div>
          <Button type="submit" disabled={add.isPending}>
            Add account
          </Button>
        </div>
      </form>
      <Err m={add.error ? add : remove.error ? remove : users} />
    </Panel>
  );
}

function Password() {
  const change = useChangePassword();
  const [current, setCurrent] = useState(""),
    [password, setPassword] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate(
      { current, password },
      {
        onSuccess: () => {
          setCurrent("");
          setPassword("");
        },
      },
    );
  };
  return (
    <Panel title="Password" note="Changing it signs you out everywhere else.">
      <form className="grid gap-3" onSubmit={submit}>
        <Field label="Current password">
          <Input type="password" value={current} autoComplete="current-password" required onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password" hint="At least 8 characters.">
          <Input type="password" value={password} autoComplete="new-password" required minLength={8} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={change.isPending}>
            Change password
          </Button>
          {change.isSuccess && <span className="text-sm text-primary">Password changed.</span>}
          <Err m={change} />
        </div>
      </form>
    </Panel>
  );
}

function ScriptToken() {
  const make = useScriptToken();
  const token = (make.data as { token?: string } | undefined)?.token;
  return (
    <Panel title="Script token" note="For the command line and your own scripts: set it as JABUTI_TOKEN, or send it as a Bearer token. It can do everything you can, so keep it private. Lasts a year.">
      {token && (
        <>
          <div className="flex items-center gap-2">
            <Input readOnly value={token} aria-label="Script token" />
            <CopyButton text={token} />
          </div>
          <p className="text-sm text-muted-foreground">Copy it now: it is not shown again.</p>
        </>
      )}
      <div className="flex gap-2">
        <Button variant="outline" disabled={make.isPending} onClick={() => make.mutate({})}>
          New token
        </Button>
        <Button
          variant="ghost"
          disabled={make.isPending}
          onClick={async () => (await confirmAsk("Revoke every script token of your account? Scripts using one stop working.")) && make.mutate({ revoke: true })}
        >
          Revoke all
        </Button>
      </div>
      <Err m={make} />
    </Panel>
  );
}

function JoinKey() {
  const { data, error } = useJoinKey(),
    renew = useNewJoinKey();
  return (
    <Panel title="Join key" note="Another machine needs this to join runs hosted here. Removing an account does not change it: make a new one if that person had it.">
      {data && (
        <div className="flex items-center gap-2">
          <Input readOnly value={data.key} aria-label="Join key" />
          <CopyButton text={data.key} />
        </div>
      )}
      {data?.fixed ? (
        <p className="text-sm text-muted-foreground">Set by JABUTI_JOIN_KEY on the server.</p>
      ) : (
        <div>
          <Button
            variant="outline"
            disabled={renew.isPending}
            onClick={async () => (await confirmAsk("Make a new join key? Machines using the old one lose access, including workers of a run in progress.")) && renew.mutate({})}
          >
            New key
          </Button>
        </div>
      )}
      <Err m={renew.error ? renew : { error }} />
    </Panel>
  );
}

/** Can workers from the internet, not only this network, reach the server? Each problem says what is wrong and, when jabuti can fix it, has a button. */
function Reachability() {
  const reach = useReach(),
    fix = useReachFix();
  const icon = { ok: <CircleCheck className="size-5 text-emerald-500" />, problem: <CircleAlert className="size-5 text-destructive" />, unknown: <CircleHelp className="size-5 text-amber-500" /> };
  return (
    <Panel
      title="Workers from the internet"
      note="Friends outside your network can lend their machines to your runs when this server can be reached from the internet. This checks your server, firewall and router."
    >
      {reach.isPending && <p className="text-sm text-muted-foreground">Checking your connection…</p>}
      {reach.data && (
        <>
          <p className={reach.data.ok ? "text-sm text-emerald-500" : "text-sm text-destructive"}>
            {reach.data.ok ? "Workers can reach this server from the internet." : "Workers outside your network cannot reach this server yet."}
          </p>
          {reach.data.url && (
            <div className="flex items-center gap-2">
              <Input readOnly value={reach.data.url} aria-label="Public address" />
              <CopyButton text={reach.data.url} />
            </div>
          )}
          <ul className="grid gap-3">
            {reach.data.checks.map((c) => (
              <li key={c.id} className="flex gap-3 text-sm">
                <span className="mt-0.5 shrink-0">{icon[c.status]}</span>
                <div className="grid gap-1.5">
                  <span className="font-medium">{c.title}</span>
                  <span className="text-muted-foreground">{c.detail}</span>
                  {c.manual && c.status !== "ok" && (
                    <span className="flex items-start gap-2 text-xs text-muted-foreground">
                      <code className="rounded bg-muted px-1.5 py-1 break-all">{c.manual}</code>
                      <CopyButton text={c.manual} />
                    </span>
                  )}
                  {c.fix && c.status !== "ok" && (
                    <div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={fix.isPending}
                        onClick={async () =>
                          (c.fix!.id !== "bind" || (await confirmAsk("Let other machines connect to this server? Anyone who can reach this computer can then try to sign in or use the join key."))) &&
                          fix.mutate({ fix: c.fix!.id })
                        }
                      >
                        {c.fix.label}
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{reach.data.warning}</p>
        </>
      )}
      <Err m={fix.error ? fix : reach} />
      <div>
        <Button variant="outline" size="sm" disabled={reach.isFetching || fix.isPending} onClick={() => void reach.refetch()}>
          <RefreshCw className={reach.isFetching ? "animate-spin" : ""} /> Check again
        </Button>
      </div>
    </Panel>
  );
}

function ShareStats() {
  const { data, error } = useShareStats(),
    set = useSetShareStats();
  return (
    <Panel
      title="Community"
      note="Anonymous: model shape, settings, losses, duration, helper count and public Hugging Face datasets of each finished run. Never your own data, names or files. Runs already sent stay there."
    >
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="accent-primary" checked={data?.share ?? false} disabled={!data || set.isPending} onChange={(e) => set.mutate({ shareStats: e.target.checked })} />
        Share finished training runs
      </label>
      <p className="text-sm">
        <CommunityLink>See what the community has learned</CommunityLink>
      </p>
      <Err m={set.error ? set : { error }} />
    </Panel>
  );
}

export function Accounts() {
  const user = useAuthStatus().data?.user;
  if (!user) return null;
  return (
    <>
      <Panel title="Signed in" note={`As ${user.name} (${user.role}) on this model server.`}>
        <div>
          <Button variant="outline" onClick={() => void signOut()}>
            <LogOut /> Sign out
          </Button>
        </div>
      </Panel>
      <Password />
      <ScriptToken />
      {user.role === "owner" && (
        <>
          <Members />
          <JoinKey />
          <Reachability />
          <ShareStats />
        </>
      )}
    </>
  );
}
