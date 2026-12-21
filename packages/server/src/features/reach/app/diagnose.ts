import { lanAddress } from "../../auth/index.ts";
import { listener } from "./listener.ts";
import { addMapping, externalIp, findGateway, mappedTo } from "./upnp.ts";

export type Check = {
  id: "bind" | "firewall" | "router" | "carrier" | "reach";
  status: "ok" | "problem" | "unknown";
  title: string;
  detail: string;
  /** a fix jabuti can apply itself */
  fix?: { id: "bind" | "firewall" | "upnp"; label: string };
  /** what to do by hand when jabuti cannot (a command to copy, or steps) */
  manual?: string;
};

export const loopback = (h: string) => /^(localhost|127\.|::1$|\[::1\])/.test(h);
/** Not routable from the internet: private ranges, link-local and the carrier-grade NAT range 100.64.0.0/10. */
export const unroutable = (ip: string) => /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip);

const RULE = "jabuti server";
const netsh = (...a: string[]) => Bun.spawnSync(["netsh", "advfirewall", "firewall", ...a], { stdout: "pipe", stderr: "pipe" });
const ruleCmd = (port: number) => `netsh advfirewall firewall add rule name="${RULE}" dir=in action=allow protocol=TCP localport=${port}`;
const hasRule = (port: number) => {
  const r = netsh("show", "rule", `name=${RULE}`);
  return r.exitCode === 0 && r.stdout.toString().includes(String(port));
};

/** Can machines on the internet reach this server, and if not, why. Each problem says whether jabuti can fix it. */
export const diagnose = async (port = listener.port) => {
  const checks: Check[] = [],
    lan = lanAddress();
  checks.push(
    loopback(listener.host)
      ? {
          id: "bind",
          status: "problem",
          title: "The server only listens on this computer",
          detail: `It is bound to ${listener.host}, so no other machine can connect, even on your own network.${listener.rebind ? " The change lasts until the server restarts; set HOST=0.0.0.0 to keep it." : ""}`,
          ...(listener.rebind ? { fix: { id: "bind" as const, label: "Listen to other machines" } } : { manual: 'Start the server with HOST=0.0.0.0 (PowerShell: $env:HOST = "0.0.0.0")' }),
        }
      : { id: "bind", status: "ok", title: "The server listens to other machines", detail: `Bound to ${listener.host}, port ${port}.` },
  );
  if (process.platform === "win32")
    checks.push(
      hasRule(port)
        ? { id: "firewall", status: "ok", title: "The Windows firewall lets the port in", detail: `A rule allows TCP port ${port}.` }
        : {
            id: "firewall",
            status: "unknown",
            title: "No firewall rule for this port",
            detail: `The Windows firewall may block connections to port ${port} (a rule for the program itself could already allow it). Adding a rule needs an administrator: if the button is refused, run the command below in a terminal opened as administrator.`,
            fix: { id: "firewall", label: "Allow it through the firewall" },
            manual: ruleCmd(port),
          },
    );
  const gw = await findGateway(),
    ip = gw ? await externalIp(gw).catch(() => undefined) : undefined;
  if (!gw)
    checks.push({
      id: "router",
      status: "problem",
      title: "Your router does not open ports by itself",
      detail: "No router answered the automatic port opening protocol (UPnP). It may be switched off, or the router may not have it.",
      manual: `In your router's settings, forward TCP port ${port} to ${lan ?? "this computer"} (look for "port forwarding" or "virtual server"), or switch UPnP on and check again.`,
    });
  else {
    const to = await mappedTo(gw, port);
    checks.push(
      to && to === lan
        ? { id: "router", status: "ok", title: "The router sends the port here", detail: `Port ${port} is forwarded to ${to}.` }
        : {
            id: "router",
            status: "problem",
            title: to ? `The router sends port ${port} to another computer (${to})` : "The router does not forward the port yet",
            detail: "Connections from the internet stop at the router.",
            ...(lan ? { fix: { id: "upnp" as const, label: `Open port ${port} on the router` } } : {}),
            manual: `Or forward TCP port ${port} to ${lan ?? "this computer"} in your router's settings.`,
          },
    );
  }
  if (ip && unroutable(ip))
    checks.push({
      id: "carrier",
      status: "problem",
      title: "Your internet provider shares one address between customers",
      detail: `The router's address on the internet is ${ip}, which cannot be reached from outside (carrier-grade NAT). Opening ports will not help.`,
      manual: "Ask your provider for a public IPv4 address (often free), or have the other machines join through a machine that has one.",
    });
  const url = ip && !unroutable(ip) ? `http://${ip}:${port}` : undefined;
  if (url && checks.every((c) => c.status !== "problem")) {
    const seen = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) }).then(
      (r) => r.ok,
      () => false,
    );
    checks.push(
      seen
        ? { id: "reach", status: "ok", title: "Reachable at its public address", detail: url }
        : {
            id: "reach",
            status: "unknown",
            title: "Could not confirm from inside your network",
            detail: `Many routers cannot loop back to their own public address, so this does not mean it is closed. Ask a friend to open ${url}/health.`,
          },
    );
  }
  return {
    checks,
    url,
    ok: checks.every((c) => c.status !== "problem"),
    warning: "Everything travels in plain HTTP, and the join key opens the worker protocol: share the address only with people you trust.",
  };
};

/** Apply one of the fixes `diagnose` offers. */
export const fix = async (id: string, port = listener.port) => {
  if (id === "bind") {
    if (!listener.rebind) throw new Error("this server cannot change its own address: start it with HOST=0.0.0.0");
    listener.rebind("0.0.0.0");
  } else if (id === "firewall") {
    if (process.platform !== "win32") throw new Error("only the Windows firewall can be changed from here");
    const r = netsh("add", "rule", `name=${RULE}`, "dir=in", "action=allow", "protocol=TCP", `localport=${port}`);
    if (r.exitCode !== 0) throw new Error(`Windows refused: this needs an administrator. In a terminal opened as administrator, run: ${ruleCmd(port)}`);
  } else if (id === "upnp") {
    const lan = lanAddress(),
      gw = await findGateway();
    if (!gw || !lan) throw new Error("no router answered");
    await addMapping(gw, port, lan);
  } else throw new Error(`unknown fix ${id}`);
};
