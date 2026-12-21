import { DropdownMenu as P } from "radix-ui";
import { ChevronRight } from "lucide-react";
import * as React from "react";
import { cn } from "@/shared/lib/utils";

const DropdownMenu = P.Root;
const DropdownMenuTrigger = P.Trigger;
const DropdownMenuContent = ({ className, sideOffset = 4, ...p }: React.ComponentProps<typeof P.Content>) => (
  <P.Portal>
    <P.Content
      sideOffset={sideOffset}
      align="end"
      className={cn(
        "z-50 min-w-32 overflow-hidden rounded-md border bg-card p-1 text-card-foreground shadow-md data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
        className,
      )}
      {...p}
    />
  </P.Portal>
);
const DropdownMenuItem = ({ className, ...p }: React.ComponentProps<typeof P.Item>) => (
  <P.Item
    className={cn(
      "relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none select-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-4",
      className,
    )}
    {...p}
  />
);

const DropdownMenuSub = P.Sub;
const DropdownMenuSubTrigger = ({ className, children, ...p }: React.ComponentProps<typeof P.SubTrigger>) => (
  <P.SubTrigger
    className={cn("flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none select-none focus:bg-accent data-[state=open]:bg-accent [&_svg]:size-4", className)}
    {...p}
  >
    {children}
    <ChevronRight className="ml-auto" />
  </P.SubTrigger>
);
const DropdownMenuSubContent = ({ className, sideOffset = 6, ...p }: React.ComponentProps<typeof P.SubContent>) => (
  <P.Portal>
    <P.SubContent
      sideOffset={sideOffset}
      className={cn(
        "z-50 max-h-72 min-w-40 overflow-y-auto rounded-md border bg-card p-1 text-card-foreground shadow-md data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
        className,
      )}
      {...p}
    />
  </P.Portal>
);

export { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger };
