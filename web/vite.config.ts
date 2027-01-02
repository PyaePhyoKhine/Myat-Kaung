import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import os from "node:os";
import path from "node:path";
import { loadEnv } from "vite";

// Vite always accepts localhost and IP addresses. Any other name in the Host header must be listed,
// which stops a web page elsewhere from reaching this server through its own domain name.
const machine = os.hostname().toLowerCase();
const extraHosts = (loadEnv("development", __dirname, "").VITE_ALLOWED_HOSTS ?? "")
  .split(",")
  .map((host) => host.trim().toLowerCase())
  .filter(Boolean);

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
    allowedHosts: [machine, `${machine}.local`, ...extraHosts],
    proxy: {
      "/api": { target: "http://127.0.0.1:4000", changeOrigin: true },
    },
  },
  preview: {
    host: true,
    port: 4173,
  },
});
