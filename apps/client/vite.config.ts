import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// A deployment can keep its preview image on a separate origin from its canonical URL.
const publicOrigin = (): Plugin => {
  let origin = "";
  let canonicalOrigin = "";
  return {
    name: "minesweeper-flags:public-origin",
    configResolved(config) {
      origin = (config.env.VITE_PUBLIC_ORIGIN ?? "").replace(/\/+$/, "");
      canonicalOrigin = (config.env.VITE_CANONICAL_ORIGIN || origin).replace(/\/+$/, "");
    },
    transformIndexHtml(html) {
      return {
        html: html.replaceAll("__PUBLIC_ORIGIN__", origin),
        tags: canonicalOrigin
          ? [{ tag: "meta", attrs: { property: "og:url", content: `${canonicalOrigin}/` } }]
          : []
      };
    }
  };
};

export default defineConfig({
  plugins: [react(), publicOrigin()],
  resolve: {
    alias: {
      "@minesweeper-flags/shared": fileURLToPath(
        new URL("../../packages/shared/src/index.ts", import.meta.url)
      )
    }
  },
  server: {
    port: 5173,
    proxy: {
      "/ws": {
        target: "ws://localhost:3001",
        ws: true
      }
    }
  }
});
