import { expect, test } from "bun:test";
import { loopback, unroutable, parseGateway } from "./index.ts";

test("which addresses cannot be reached from outside", () => {
  for (const ip of ["10.0.0.4", "192.168.1.9", "172.20.1.1", "100.64.0.1", "100.127.255.1", "169.254.1.1"]) expect(unroutable(ip)).toBe(true);
  for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "186.12.4.5"]) expect(unroutable(ip)).toBe(false);
});

test("loopback binds", () => {
  for (const h of ["127.0.0.1", "localhost", "::1"]) expect(loopback(h)).toBe(true);
  for (const h of ["0.0.0.0", "192.168.1.5", "::"]) expect(loopback(h)).toBe(false);
});

test("the router's port-mapping service is found in its description", () => {
  const xml = `<root><device><serviceList><service><serviceType>urn:schemas-upnp-org:service:Layer3Forwarding:1</serviceType><controlURL>/l3</controlURL></service></serviceList>
    <deviceList><device><deviceList><device><serviceList><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl/IPConn</controlURL></service></serviceList></device></deviceList></device></deviceList></device></root>`;
  expect(parseGateway(xml, "http://192.168.0.1:5000/rootDesc.xml")).toEqual({ service: "urn:schemas-upnp-org:service:WANIPConnection:1", control: "http://192.168.0.1:5000/ctl/IPConn" });
  expect(parseGateway("<root/>", "http://x/")).toBeUndefined();
});
