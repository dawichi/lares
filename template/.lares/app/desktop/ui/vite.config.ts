import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The desktop app embeds dist/ at compile time (Tauri `frontendDist`); there is no dev server (no devUrl).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  resolve: {
    alias: [
      // Radix Dialog and DropdownMenu lock the page scroll with react-remove-scroll, which injects a <style>
      // element that the strict CSP refuses. A CSP-safe stand-in with the same API (src/vendor/remove-scroll.tsx).
      // A leading "/" is the project root (this folder) for Vite.
      { find: /^react-remove-scroll$/, replacement: "/src/vendor/remove-scroll.tsx" },
    ],
  },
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
