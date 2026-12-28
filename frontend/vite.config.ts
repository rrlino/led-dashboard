import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// Dev proxy: same-origin /api + /images → Pi 5 dashboard.
// The Pi address comes from VITE_DEV_API (see .env.example) with localhost
// as fallback — no more hardcoded rewrites when the Pi moves.
// Prod: Flask serves the built dist/ at / so relative paths just work.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const target = env.VITE_DEV_API || "http://127.0.0.1:7575";
  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        "/api": { target, changeOrigin: true },
        "/images": { target, changeOrigin: true },
      },
    },
    build: {
      outDir: "dist",
      sourcemap: true,
    },
  };
});
