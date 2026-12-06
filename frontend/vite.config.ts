import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/app/",
  plugins: [react()],
  build: {
    outDir: "dist", emptyOutDir: false, sourcemap: false, chunkSizeWarningLimit: 900, target: "es2020", cssCodeSplit: true,
    // the React runtime changes rarely: its own file stays cached in browsers across every deploy of the app code
    // the Data Explorer's sandboxed chart builder (gw.html) is built separately into one self-contained page: vite.gw.config.ts
    rollupOptions: { output: { manualChunks: id => /node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|@remix-run)\//.test(id) ? "vendor" : undefined } },
  },   // keep older chunks: open tabs still find them after a deploy
});
