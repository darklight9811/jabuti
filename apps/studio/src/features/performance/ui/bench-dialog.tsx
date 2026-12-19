import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Err } from "@/shared/components/bits";
import { useKernelBenchmark } from "@/features/performance/io/hooks";
import { gpuBench } from "@/features/performance/helpers/gpu";

/** Kernel benchmark on the model server, and a WebGPU matmul in this browser. */
export function BenchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const micro = useKernelBenchmark();
  const [gpu, setGpu] = useState<string[]>([]),
    [gpuErr, setGpuErr] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Benchmarks</DialogTitle>
          <DialogDescription>How fast the matrix kernels run: on the model server's CPU backends, and on this browser's GPU.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={micro.isPending} onClick={() => micro.mutate({})}>
            Kernel benchmark (server)
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setGpuErr("");
              setGpu(["running…"]);
              gpuBench().then(setGpu, (e) => {
                setGpu([]);
                setGpuErr(String(e));
              });
            }}
          >
            WebGPU matmul (this browser)
          </Button>
          <Err m={micro} />
          {gpuErr && <span className="text-sm text-destructive">{gpuErr}</span>}
        </div>
        {micro.data && (
          <div className="grid gap-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Backend</TableHead>
                  {micro.data.backends[0]?.matmul.map((m) => (
                    <TableHead key={m.n} className="text-right">
                      {m.n}² GFLOPS
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {micro.data.backends.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="font-mono">{b.id}</TableCell>
                    {b.matmul.map((m) => (
                      <TableCell key={m.n} className="text-right tabular-nums">
                        {m.gflops.toFixed(2)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="text-sm text-muted-foreground">
              Ops (ms, 256²):{" "}
              {Object.entries(micro.data.ops)
                .map(([k, x]) => `${k} ${x.toFixed(2)}`)
                .join(" · ")}
            </p>
          </div>
        )}
        {gpu.length > 0 && <pre>{gpu.join("\n")}</pre>}
      </DialogContent>
    </Dialog>
  );
}
