import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The desktop app embeds dist/ at compile time (Tauri `frontendDist`); there is no dev server (no devUrl).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // No inline scripts or styles: the CSP allows only 'self'.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    target: "es2022",
    // Vega (about 800 kB) is its own chunk, loaded only when a chart view opens (LARES-042).
    chunkSizeWarningLimit: 900,
  },
});
