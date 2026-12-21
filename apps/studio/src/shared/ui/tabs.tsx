import { Tabs as TabsPrimitive } from "radix-ui";
import * as React from "react";
import { cn } from "@/shared/lib/utils";

const Tabs = ({ className, ...p }: React.ComponentProps<typeof TabsPrimitive.Root>) => <TabsPrimitive.Root data-slot="tabs" className={cn("flex flex-col gap-5", className)} {...p} />;
const TabsList = ({ className, ...p }: React.ComponentProps<typeof TabsPrimitive.List>) => (
  <TabsPrimitive.List data-slot="tabs-list" className={cn("inline-flex w-fit items-center gap-5 border-b text-muted-foreground", className)} {...p} />
);
const TabsTrigger = ({ className, ...p }: React.ComponentProps<typeof TabsPrimitive.Trigger>) => (
  <TabsPrimitive.Trigger
    data-slot="tabs-trigger"
    className={cn(
      "-mb-px inline-flex items-center justify-center gap-1.5 border-b-2 border-transparent pb-2 text-sm font-medium whitespace-nowrap transition-colors outline-none hover:text-foreground focus-visible:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground [&_svg]:size-4",
      className,
    )}
    {...p}
  />
);
const TabsContent = ({ className, ...p }: React.ComponentProps<typeof TabsPrimitive.Content>) => <TabsPrimitive.Content data-slot="tabs-content" className={cn("outline-none", className)} {...p} />;

export { Tabs, TabsContent, TabsList, TabsTrigger };
