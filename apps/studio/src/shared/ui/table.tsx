import * as React from "react";
import { cn } from "@/shared/lib/utils";

const Table = ({ className, ...p }: React.ComponentProps<"table">) => (
  <div data-slot="table-container" className="relative w-full overflow-x-auto rounded-lg border">
    <table data-slot="table" className={cn("w-full caption-bottom border-collapse text-[13px]", className)} {...p} />
  </div>
);
const TableHeader = ({ className, ...p }: React.ComponentProps<"thead">) => <thead data-slot="table-header" className={cn("bg-muted/40 [&_tr]:border-b", className)} {...p} />;
const TableBody = ({ className, ...p }: React.ComponentProps<"tbody">) => <tbody data-slot="table-body" className={cn("[&_tr:last-child]:border-0", className)} {...p} />;
const TableRow = ({ className, ...p }: React.ComponentProps<"tr">) => <tr data-slot="table-row" className={cn("border-b transition-colors hover:bg-muted/50", className)} {...p} />;
const TableHead = ({ className, ...p }: React.ComponentProps<"th">) => (
  <th data-slot="table-head" className={cn("h-8 px-3 text-left align-middle text-[11px] font-medium tracking-wide whitespace-nowrap text-muted-foreground uppercase", className)} {...p} />
);
const TableCell = ({ className, ...p }: React.ComponentProps<"td">) => <td data-slot="table-cell" className={cn("px-3 py-1.5 align-middle", className)} {...p} />;

export { Table, TableBody, TableCell, TableHead, TableHeader, TableRow };
