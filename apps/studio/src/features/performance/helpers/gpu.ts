/* eslint-disable @typescript-eslint/no-explicit-any */
// WebGPU matmul benchmark in this browser (the server's CPU backends cannot use it: matmul there is synchronous, WebGPU readback is not).
const WGSL = `@group(0) @binding(0) var<storage,read> A:array<f32>;@group(0) @binding(1) var<storage,read> B:array<f32>;@group(0) @binding(2) var<storage,read_write> C:array<f32>;@group(0) @binding(3) var<uniform> n:u32;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) g:vec3<u32>){if(g.x>=n||g.y>=n){return;}var s=0.0;for(var k=0u;k<n;k++){s+=A[g.y*n+k]*B[k*n+g.x];}C[g.y*n+g.x]=s;}`;

export async function gpuBench(): Promise<string[]> {
  const gpu = (navigator as any).gpu;
  if (!gpu) return ["WebGPU is not available in this browser"];
  const adapter = await gpu.requestAdapter();
  if (!adapter) return ["no GPU adapter"];
  const dev = await adapter.requestDevice(),
    pipe = dev.createComputePipeline({ layout: "auto", compute: { module: dev.createShaderModule({ code: WGSL }), entryPoint: "main" } });
  const STORAGE = 0x80,
    COPY_DST = 0x8,
    COPY_SRC = 0x4,
    UNIFORM = 0x40,
    MAP_READ = 0x1;
  const buf = (n: number, usage: number, init?: Float32Array) => {
    const b = dev.createBuffer({ size: n * 4, usage });
    if (init) dev.queue.writeBuffer(b, 0, init);
    return b;
  };
  const out = [adapter.info?.description || adapter.info?.vendor || "GPU"];
  for (const n of [64, 256, 512, 1024]) {
    const a = Float32Array.from({ length: n * n }, (_, i) => Math.sin(i)),
      b = Float32Array.from({ length: n * n }, (_, i) => Math.cos(i * 0.7));
    const u = STORAGE | COPY_DST | COPY_SRC,
      A = buf(n * n, u, a),
      B = buf(n * n, u, b),
      C = buf(n * n, u),
      U = dev.createBuffer({ size: 16, usage: UNIFORM | COPY_DST });
    dev.queue.writeBuffer(U, 0, new Uint32Array([n]));
    const bg = dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [A, B, C, U].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const run = () => {
      const e = dev.createCommandEncoder(),
        p = e.beginComputePass();
      p.setPipeline(pipe);
      p.setBindGroup(0, bg);
      p.dispatchWorkgroups(Math.ceil(n / 8), Math.ceil(n / 8));
      p.end();
      dev.queue.submit([e.finish()]);
    };
    run();
    await dev.queue.onSubmittedWorkDone();
    const it = n >= 512 ? 5 : 20,
      t = performance.now();
    for (let i = 0; i < it; i++) run();
    await dev.queue.onSubmittedWorkDone();
    let line = `${n}²: ${((2 * n ** 3) / ((performance.now() - t) / it / 1000) / 1e9).toFixed(1)} GFLOPS`;
    if (n <= 256) {
      const rb = dev.createBuffer({ size: n * n * 4, usage: MAP_READ | COPY_DST }),
        e = dev.createCommandEncoder();
      e.copyBufferToBuffer(C, 0, rb, 0, n * n * 4);
      dev.queue.submit([e.finish()]);
      await rb.mapAsync(1);
      const g = new Float32Array(rb.getMappedRange()),
        ref = (i: number, j: number) => {
          let s = 0;
          for (let k = 0; k < n; k++) s += a[i * n + k]! * b[k * n + j]!;
          return s;
        };
      line += ` · max err ${Math.max(
        ...[
          [0, 0],
          [n - 1, n - 1],
          [n >> 1, 3],
        ].map(([i, j]) => Math.abs(g[i! * n + j!]! - ref(i!, j!))),
      ).toExponential(1)}`;
      const o = new Float32Array(n * n),
        t0 = performance.now();
      for (let i = 0; i < n; i++)
        for (let k = 0; k < n; k++) {
          const x = a[i * n + k]!;
          for (let j = 0; j < n; j++) o[i * n + j]! += x * b[k * n + j]!;
        }
      line += ` · JS cpu ${((2 * n ** 3) / ((performance.now() - t0) / 1000) / 1e9).toFixed(2)} GFLOPS`;
    }
    out.push(line);
  }
  return out;
}
