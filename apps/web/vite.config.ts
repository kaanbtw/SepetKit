import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL(".", import.meta.url)),
  publicDir: fileURLToPath(new URL("./public", import.meta.url)),
  base: "/",
  build: { outDir: fileURLToPath(new URL(mode === "hosted-demo" ? "./dist-dev" : "./dist", import.meta.url)), emptyOutDir: true },
  define: { "import.meta.env.VITE_HOSTED_DEMO": JSON.stringify(mode === "hosted-demo" ? "1" : "0") },
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
}));
