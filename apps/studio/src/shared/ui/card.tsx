import * as React from "react";
import { cn } from "@/shared/lib/utils";

const Card = ({ className, ...p }: React.ComponentProps<"div">) => <div data-slot="card" className={cn("flex flex-col gap-4 py-2 text-card-foreground", className)} {...p} />;
const CardHeader = ({ className, ...p }: React.ComponentProps<"div">) => <div data-slot="card-header" className={cn("flex flex-col gap-1", className)} {...p} />;
const CardTitle = ({ className, ...p }: React.ComponentProps<"div">) => <div data-slot="card-title" className={cn("text-base leading-none font-semibold", className)} {...p} />;
const CardDescription = ({ className, ...p }: React.ComponentProps<"div">) => <div data-slot="card-description" className={cn("text-sm text-muted-foreground", className)} {...p} />;
const CardContent = ({ className, ...p }: React.ComponentProps<"div">) => <div data-slot="card-content" className={cn("", className)} {...p} />;

export { Card, CardContent, CardDescription, CardHeader, CardTitle };
