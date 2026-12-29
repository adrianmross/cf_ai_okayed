import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { keeper } from "./keeper.ts";
import { tapper } from "./tapper.ts";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), keeper(), tapper()],
  server: { port: 5175 },
  // `vite preview` serves the built site. A phone's camera needs https, which sharing this port on a tailnet gives.
  preview: { port: 8791, strictPort: true, allowedHosts: [".ts.net"] },
  build: { target: "es2022", chunkSizeWarningLimit: 1200, rollupOptions: { input: ["index.html", "pace.html"] } },
});
