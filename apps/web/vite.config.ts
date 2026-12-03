import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const apiPort = Number(process.env.HIVE_PORT ?? 4777);
const webPort = Number(process.env.HIVE_WEB_PORT ?? 5173);

export default defineConfig({
  // React Compiler memoizes for us: components never use useMemo/useCallback by hand.
  plugins: [react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: webPort,
    strictPort: true,
    proxy: {
      // ws: the embedded terminal's WebSocket (/api/terminal) goes through the same proxy.
      // changeOrigin rewrites Host to 127.0.0.1:4777, which the server's host allowlist accepts.
      "/api": { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true, ws: true },
    },
  },
});
