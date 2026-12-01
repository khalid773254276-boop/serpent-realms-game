import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile()],
  // Relative base: the same dist/ is served by Vite, by the Capacitor Android WebView
  // (https://localhost) and could be opened from file://. Absolute "/" paths break in the
  // WebView, so every emitted URL stays relative.
  base: "./",
  // Arena serves the dev server through a per-session preview host; accept it and any
  // similar host instead of maintaining a hard-coded allowlist.
  server: { host: "0.0.0.0", allowedHosts: true },
  preview: { host: "0.0.0.0", allowedHosts: true },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
