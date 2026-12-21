import { Select as P } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import * as React from "react";
import { cn } from "@/shared/lib/utils";

const NONE = "\0none"; // radix items cannot have an empty value

/** `<option>`s anywhere in the children, fragments and arrays included. */
const options = (children: React.ReactNode): { value: string; label: React.ReactNode; disabled?: boolean }[] =>
  React.Children.toArray(children).flatMap((c) => {
    if (!React.isValidElement(c)) return [];
    const p = c.props as { value?: string; children?: React.ReactNode; disabled?: boolean };
    return c.type === "option" ? [{ value: p.value ?? String(p.children ?? ""), label: p.children, disabled: p.disabled }] : options(p.children);
  });

/** Our own select with the `<NativeSelect>` API: `<option>` children, `value`, and `onChange` that gets `{ target: { value } }`. */
export function Select({
  className,
  value,
  onChange,
  children,
  disabled,
  ...rest
}: {
  value?: string;
  onChange?: (e: { target: { value: string } }) => void;
  children: React.ReactNode;
} & Omit<React.ComponentProps<typeof P.Trigger>, "value" | "onChange">) {
  const items = options(children),
    shown = items.find((o) => o.value === value);
  return (
    <P.Root value={value === "" ? NONE : value} onValueChange={(v) => onChange?.({ target: { value: v === NONE ? "" : v } })} disabled={disabled}>
      <P.Trigger
        data-slot="select"
        {...rest}
        className={cn(
          "flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-2 text-left text-sm shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50",
          className,
        )}
      >
        <span className="truncate">{shown?.label ?? value}</span>
        <ChevronDown className="size-4 shrink-0 opacity-60" />
      </P.Trigger>
      <P.Portal>
        <P.Content
          position="popper"
          sideOffset={4}
          className="z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border bg-card p-1 text-card-foreground shadow-md data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <P.Viewport>
            {items.map((o) => (
              <P.Item
                key={o.value}
                value={o.value === "" ? NONE : o.value}
                disabled={o.disabled}
                className="relative flex cursor-default items-center rounded-sm py-1.5 pr-8 pl-2 text-sm outline-none select-none focus:bg-accent data-[disabled]:opacity-50"
              >
                <P.ItemText>{o.label}</P.ItemText>
                <P.ItemIndicator className="absolute right-2">
                  <Check className="size-4" />
                </P.ItemIndicator>
              </P.Item>
            ))}
          </P.Viewport>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
