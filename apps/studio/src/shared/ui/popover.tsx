import { Popover as P } from "radix-ui";
import * as React from "react";
import { cn } from "@/shared/lib/utils";

const Popover = P.Root;
const PopoverTrigger = P.Trigger;
const PopoverContent = ({ className, sideOffset = 8, align = "end", ...p }: React.ComponentProps<typeof P.Content>) => (
  <P.Portal>
    <P.Content
      sideOffset={sideOffset}
      align={align}
      className={cn(
        "z-50 rounded-lg bg-card p-0 text-card-foreground shadow-lg ring-1 ring-border outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
        className,
      )}
      {...p}
    />
  </P.Portal>
);

export { Popover, PopoverContent, PopoverTrigger };
