import { LanguageSelect } from "@/shared/i18n/language-select";
import { CommunityLink } from "@/shared/components/community-link";
import { Eye, EyeOff, Loader2, Lock, Network, ShieldCheck, Sprout, User } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Logo } from "@/shared/components/logo";
import { useNavigate } from "@tanstack/react-router";
import { useSignIn } from "@/features/auth/io/hooks";

const POINTS = [
  [Sprout, "An LLM grown from scratch", "Built to become a Brazilian flagship model."],
  [Network, "Trained together", "Your machines, and your friends', on one run."],
  [ShieldCheck, "Yours", "Data, weights and accounts stay on your server."],
] as const;

/** Faint tortoise-shell hexagons behind the page. */
const Shells = () => (
  <svg aria-hidden className="pointer-events-none absolute inset-0 size-full text-primary/15 [mask-image:radial-gradient(75%_75%_at_30%_40%,black,transparent)]">
    <defs>
      <pattern id="scutes" width="56" height="97" patternUnits="userSpaceOnUse">
        <path d="M28 0 56 16v33L28 65 0 49V16zM28 65v32" fill="none" stroke="currentColor" />
      </pattern>
    </defs>
    <rect width="100%" height="100%" fill="url(#scutes)" />
  </svg>
);

/** The logo with machines circling it: a run shared between computers. */
const Orbit = () => (
  <div aria-hidden className="relative grid size-64 place-items-center">
    {[
      ["inset-0", "18s", "bg-[var(--glow)]"],
      ["inset-7", "12s", "bg-[var(--glow-2)]"],
      ["inset-14", "8s", "bg-[var(--glow-3)]"],
    ].map(([inset, duration, dot], i) => (
      <div
        key={inset}
        className={`absolute ${inset} rounded-full border border-dashed border-primary/30 motion-safe:animate-spin`}
        style={{ animationDuration: duration, animationDirection: i === 1 ? "reverse" : "normal" }}
      >
        <span className={`absolute -top-1.5 left-1/2 size-3 rounded-full shadow-[0_0_14px_currentColor] ${dot}`} />
        <span className={`absolute -bottom-1 left-1/2 size-2 rounded-full opacity-60 ${dot}`} />
      </div>
    ))}
    <div className="absolute size-32 rounded-full bg-primary/20 blur-3xl motion-safe:animate-pulse" />
    <Logo className="relative size-24 drop-shadow-[0_0_24px_#3de8ff80]" />
  </div>
);

export function SignIn({ register }: { register: boolean }) {
  const [name, setName] = useState(""),
    [password, setPassword] = useState(""),
    [show, setShow] = useState(false),
    [shareStats, setShareStats] = useState(false),
    signIn = useSignIn(register),
    go = useNavigate();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // a fresh sign-in starts at the services page, unless it came back to a page of its own
    signIn.mutate({ name, password, ...(register ? { shareStats } : {}) }, { onSuccess: () => location.pathname === "/" && void go({ to: "/services" }) });
  };
  const icon = "pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground";
  return (
    // covers whatever frames it (the onboarding wizard), so sign-in is always a page of its own
    <div className="fixed inset-0 z-50 overflow-y-auto bg-background">
      <Shells />
      <div className="relative mx-auto grid min-h-full max-w-5xl items-center gap-10 px-5 py-8 lg:grid-cols-[1.1fr_1fr]">
        <aside className="hidden justify-items-center gap-10 lg:grid">
          <Orbit />
          <ul className="grid gap-5">
            {POINTS.map(([Icon, title, text]) => (
              <li key={title} className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-primary/10 text-primary">
                  <Icon className="size-4" />
                </span>
                <span>
                  <span className="block font-medium">{title}</span>
                  <span className="text-muted-foreground">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </aside>

        <div className="mx-auto w-full max-w-sm motion-safe:animate-in motion-safe:duration-500 motion-safe:fade-in motion-safe:slide-in-from-bottom-4">
          <div className="mb-6 flex items-center justify-center gap-3">
            <Logo className="size-11" />
            <span className="bg-gradient-to-r from-[var(--glow-3)] via-[var(--glow)] to-[var(--glow-2)] bg-clip-text text-3xl font-bold tracking-tight text-transparent">jabuti</span>
          </div>
          {/* a gradient hairline around the card */}
          <div className="rounded-2xl bg-gradient-to-br from-[var(--glow-3)]/60 via-[var(--glow)]/15 to-[var(--glow-2)]/60 p-px shadow-[0_20px_60px_-20px_#3de8ff40]">
            <div className="rounded-[calc(1rem-1px)] bg-card/95 p-7 backdrop-blur">
              <h2 className="text-xl font-semibold">{register ? "Claim your server" : "Welcome back"}</h2>
              <p className="mt-1 text-muted-foreground">
                {register ? "This is the first account here, so it becomes the owner." : "Sign in to your model server. Ask its owner if you need an account."}
              </p>
              <form className="mt-6 grid gap-4" onSubmit={submit}>
                <div className="grid gap-1.5">
                  <label htmlFor="auth-name" className="font-medium">
                    Name
                  </label>
                  <div className="relative">
                    <User className={icon} />
                    <Input id="auth-name" className="h-10 pl-9" value={name} autoComplete="username" autoFocus required maxLength={64} onChange={(e) => setName(e.target.value)} />
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <label htmlFor="auth-password" className="font-medium">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className={icon} />
                    <Input
                      id="auth-password"
                      type={show ? "text" : "password"}
                      className="h-10 px-9"
                      value={password}
                      autoComplete={register ? "new-password" : "current-password"}
                      required
                      minLength={register ? 8 : undefined}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:text-foreground"
                      aria-label={show ? "Hide password" : "Show password"}
                      aria-pressed={show}
                      onClick={() => setShow((s) => !s)}
                    >
                      {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  {register && <p className="text-xs text-muted-foreground">At least 8 characters.</p>}
                </div>
                {register && (
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-1 accent-primary" checked={shareStats} onChange={(e) => setShareStats(e.target.checked)} />
                    <span>
                      Help others: share my training runs with the community
                      <span className="block text-xs text-muted-foreground">
                        Anonymous: model shape, settings, losses, duration, helper count and which public Hugging Face datasets were used. Never your own data, names or files. You can change this in
                        Settings. <CommunityLink>See the statistics page</CommunityLink>
                      </span>
                    </span>
                  </label>
                )}
                <Button
                  type="submit"
                  size="lg"
                  className="mt-1 bg-gradient-to-r from-[var(--glow-3)] via-[var(--glow)] to-[var(--glow-2)] font-semibold hover:brightness-110"
                  disabled={signIn.isPending}
                >
                  {signIn.isPending && <Loader2 className="animate-spin" />}
                  {register ? "Create owner account" : "Sign in"}
                </Button>
                {signIn.error && (
                  <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive">
                    {signIn.error.message}
                  </p>
                )}
              </form>
            </div>
          </div>
          <div className="mt-4 flex justify-center">
            <LanguageSelect />
          </div>
        </div>
      </div>
    </div>
  );
}
