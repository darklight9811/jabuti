# simulator
Real coordinator + real workers in one process, joined by links that misbehave on purpose: latency, jitter, bandwidth, packet loss (a lost push is noticed after `timeoutMs`), slow devices, peers that leave, and bad actors (`flip`, `noise`, `zero`, `nan`).
Use it in every later distributed test: `simulate({job, strategy, peers: [peer({latencyMs: 20}), peer({behavior: "nan"}), ...]})`.
Caveat: all compute shares one CPU, so loss/bytes/stall behaviour is faithful but throughput is not a parallel-speedup measurement. The studio runs a faulty scenario next to an ideal control and plots both.
