import { Slider as P } from "radix-ui";
import { cn } from "@/shared/lib/utils";

/** A one-thumb slider over 0..max whole steps. */
export const Slider = ({
  className,
  value,
  onValueChange,
  "aria-label": label,
  ...p
}: Omit<React.ComponentProps<typeof P.Root>, "value" | "onValueChange"> & { value: number; onValueChange: (v: number) => void }) => (
  <P.Root className={cn("relative flex h-5 w-full touch-none items-center select-none data-[disabled]:opacity-40", className)} value={[value]} onValueChange={([v]) => onValueChange(v!)} {...p}>
    <P.Track className="relative h-1.5 grow rounded-full bg-muted">
      <P.Range className="absolute h-full rounded-full bg-primary" />
    </P.Track>
    <P.Thumb
      aria-label={label}
      className="block size-4 rounded-full bg-primary shadow-md ring-offset-background transition-shadow outline-none hover:ring-4 hover:ring-primary/20 focus-visible:ring-4 focus-visible:ring-primary/30"
    />
  </P.Root>
);
