import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const srcUrl = new URL("./src", import.meta.url);
const srcPath = decodeURIComponent(
  srcUrl.pathname.replace(/^\/([A-Za-z]:)/, "$1")
);

export default defineConfig(({ command, isPreview }) => ({
  base: command === "build" || isPreview ? "/trick-taking-trainer/" : "/",
  plugins: [react()],
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      reporter: ["text", "html", "json-summary"],
      reportsDirectory: "coverage",
      exclude: ["**/*.d.ts", "**/__tests__/**"],
    },
  },
  resolve: {
    alias: {
      "@": srcPath,
    },
  },
}));
