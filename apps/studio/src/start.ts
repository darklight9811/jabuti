import { createStart } from "@tanstack/react-start";

// A client app over a local API: TanStack DB collections are client-only, so render on the client.
export const startInstance = createStart(() => ({ defaultSsr: false }));
