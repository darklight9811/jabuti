import type { Link } from "./protocol.ts";
import { httpLink } from "./transports/http.ts";
import { wsLink } from "./transports/ws.ts";

/** ws://host:port/ws or http://host:port */
export const connect = (url: string): Link => (url.startsWith("ws") ? wsLink(url) : httpLink(url.replace(/\/$/, "")));
