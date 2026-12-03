import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react()],

  // @libretune/gauge-core is a workspace sibling consumed as TypeScript
  // source (npm `file:` dependency → symlink outside this crate). Keep it
  // out of Vite's dependency pre-bundling so its source flows through the
  // normal transform pipeline, and let the dev server read from the repo
  // root where the symlink points.
  optimizeDeps: {
    exclude: ['@libretune/gauge-core'],
  },
  server: {
    fs: {
      allow: ['..', '../..'],
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
