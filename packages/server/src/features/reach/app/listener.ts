/** How the process serves: set by whoever owns the listening socket (apps/server), read by the reachability check. `rebind` is absent when the host cannot move its own socket. */
export const listener: { host: string; port: number; rebind?: (host: string) => void } = { host: "127.0.0.1", port: 3000 };
