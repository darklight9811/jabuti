import { createSocket } from "node:dgram";

/** The router's port-mapping service (UPnP IGD), found by asking the network. Nothing leaves the local network. */
export type Gateway = { control: string; service: string };

const SOAP = (service: string, action: string, args: Record<string, string | number>) =>
  `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${service}">${Object.entries(
    args,
  )
    .map(([k, v]) => `<${k}>${v}</${k}>`)
    .join("")}</u:${action}></s:Body></s:Envelope>`;

const call = async (g: Gateway, action: string, args: Record<string, string | number> = {}) => {
  const res = await fetch(g.control, {
    method: "POST",
    headers: { "content-type": 'text/xml; charset="utf-8"', soapaction: `"${g.service}#${action}"` },
    body: SOAP(g.service, action, args),
    signal: AbortSignal.timeout(4000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(/<errorDescription>([^<]*)/.exec(text)?.[1] ?? `the router answered ${res.status}`);
  return text;
};

/** The control URL of the WAN connection service in a device description. */
export const parseGateway = (xml: string, location: string): Gateway | undefined => {
  const m = /<serviceType>(urn:schemas-upnp-org:service:WAN(?:IP|PPP)Connection:\d)<\/serviceType>[\s\S]*?<controlURL>([^<]+)<\/controlURL>/.exec(xml);
  return m ? { service: m[1]!, control: new URL(m[2]!, location).href } : undefined;
};

export const findGateway = (timeout = 2000) =>
  new Promise<Gateway | undefined>((resolve) => {
    const s = createSocket("udp4");
    let over = false;
    const done = (g?: Gateway) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      s.close();
      resolve(g);
    };
    const timer = setTimeout(done, timeout);
    s.on("error", () => done());
    s.on("message", async (m) => {
      const at = /^location:\s*(.+)$/im.exec(m.toString())?.[1]?.trim();
      if (!at) return;
      try {
        const g = parseGateway(await (await fetch(at, { signal: AbortSignal.timeout(2000) })).text(), at);
        if (g) done(g);
      } catch {}
    });
    s.send(
      Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n\r\n`),
      1900,
      "239.255.255.250",
    );
  });

/** The address the internet sees this network as. */
export const externalIp = async (g: Gateway) => /<NewExternalIPAddress>([^<]*)/.exec(await call(g, "GetExternalIPAddress"))?.[1] || undefined;

/** Which machine on the network the router sends this port to, if it does. */
export const mappedTo = async (g: Gateway, port: number) => {
  try {
    return /<NewInternalClient>([^<]*)/.exec(await call(g, "GetSpecificPortMappingEntry", { NewRemoteHost: "", NewExternalPort: port, NewProtocol: "TCP" }))?.[1];
  } catch {
    return undefined; // the router errors when there is no such mapping
  }
};

export const addMapping = (g: Gateway, port: number, client: string) =>
  call(g, "AddPortMapping", {
    NewRemoteHost: "",
    NewExternalPort: port,
    NewProtocol: "TCP",
    NewInternalPort: port,
    NewInternalClient: client,
    NewEnabled: 1,
    NewPortMappingDescription: "jabuti",
    NewLeaseDuration: 0,
  });
