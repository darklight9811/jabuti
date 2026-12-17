import { createFileRoute } from "@tanstack/react-router";

const upstream = process.env.JABUTI_URL ?? "http://localhost:3000"; // the model server (bun run serve)
const forward = ({ request }: { request: Request }) => {
  const u = new URL(request.url);
  return fetch(upstream + u.pathname + u.search, { method: request.method, headers: request.headers, body: request.body, duplex: "half" } as RequestInit);
};

export const Route = createFileRoute("/api/$")({ server: { handlers: { GET: forward, POST: forward, PUT: forward, DELETE: forward } } });
