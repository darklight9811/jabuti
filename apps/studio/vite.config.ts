import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  optimizeDeps: { include: ["react/jsx-runtime", "react/jsx-dev-runtime"] },
  plugins: [
    tanstackStart(),
    // every component's text goes through the translating JSX runtime in src/shared/i18n
    react({ jsxImportSource: "@/shared/i18n" }),
    tailwindcss(),
    // the React plugin pre-bundles the JSX runtime as if it were a library; ours is source, and edits to it and its messages must reach the dev server
    {
      name: "i18n-runtime-is-source",
      configResolved(c) {
        for (const { optimizeDeps: o } of [c, ...Object.values(c.environments)]) o.include = o.include?.filter((i) => !i.startsWith("@/shared/i18n"));
      },
    },
  ], // tanstackStart must come before react
});
