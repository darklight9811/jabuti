import { Link } from "@tanstack/react-router";
import { Check, Loader2 } from "lucide-react";
import { type ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Label } from "@/shared/ui/label";
import { type UseMutationResult } from "@tanstack/react-query";
import { type Started } from "@/features/datasets/domain/schemas";

export const Field = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) => (
  <div className={`grid gap-1.5 ${className ?? ""}`}>
    <Label>{label}</Label>
    {children}
  </div>
);

/** Hoisted: defining it inside Datasets would remount the inputs (and drop focus) on every keystroke. */
export const Panel = ({
  icon,
  title,
  note,
  m,
  go,
  label,
  ready,
  children,
}: {
  icon: ReactNode;
  title: string;
  note: string;
  m: UseMutationResult<Started, Error, unknown>;
  go: () => void;
  label: string;
  ready: boolean;
  children: ReactNode;
}) => (
  <Card>
    <CardHeader>
      <CardTitle className="flex items-center gap-2 text-primary [&_svg]:size-4">
        {icon}
        {title}
      </CardTitle>
      <CardDescription>{note}</CardDescription>
    </CardHeader>
    <CardContent className="grid gap-4">
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!ready || m.isPending} onClick={go}>
          {m.isPending && <Loader2 className="animate-spin" />}
          {label}
        </Button>
        {m.error && <span className="text-sm text-destructive">{m.error.message}</span>}
      </div>
      {m.data && "stream" in m.data && <p className="text-sm text-primary">Added. It is fetched each time it is read.</p>}
      {m.data && !("stream" in m.data) && (
        <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
          <div className="flex items-center gap-2 text-primary">
            <Check className="size-4" />
            Started in the background. It keeps going if you leave this page.
          </div>
          <Link to="/operations" className="mt-1 inline-block underline">
            Follow it on Operations
          </Link>
        </div>
      )}
    </CardContent>
  </Card>
);
