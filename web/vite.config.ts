import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
  // host: true → listen on 0.0.0.0 (phone / LAN မှာ http://<server-ip>:5173)
  // Windows Firewall: inbound allow TCP 5173 (web) နှင့် 4000 (API) ချန်ပေးရန်
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:4000", changeOrigin: true },
    },
  },
  preview: {
    host: true,
    port: 4173,
  },
});
