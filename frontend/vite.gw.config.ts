import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The Data Explorer's chart builder (Graphic Walker) runs in a sandboxed frame with an opaque origin, so it can't reach the
// dashboard's session or pages. Such a frame can't fetch module scripts through Cloudflare Access either (they are fetched
// without cookies), so it is built as ONE file that scripts/inline-gw.mjs folds into dist/gw.html.
export default defineConfig({
  base: "/app/",
  plugins: [react()],
  build: {
    outDir: "dist-gw", emptyOutDir: true, sourcemap: false, target: "es2020", cssCodeSplit: false, modulePreload: false,
    chunkSizeWarningLimit: 6000, assetsInlineLimit: 100_000_000,
    rollupOptions: { input: "gw.html", output: { inlineDynamicImports: true, entryFileNames: "gw.js", assetFileNames: "gw[extname]" } },
  },
});
