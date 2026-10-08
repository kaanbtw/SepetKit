import { copyFile, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const outputRoot = fileURLToPath(new URL("./dist", import.meta.url));
const cartView = fileURLToPath(new URL("./src/cart-view.js", import.meta.url));
const appearance = fileURLToPath(import.meta.resolve("@sepetkit/contracts/cart-appearance"));

await rm(outputRoot, { recursive: true, force: true });
await mkdir(outputRoot, { recursive: true });
const result = await Bun.build({
  entrypoints: [cartView, appearance],
  outdir: outputRoot,
  target: "browser",
  format: "esm",
  naming: "[name].[ext]",
  splitting: false,
});
if (!result.success) throw new AggregateError(result.logs, "Embed module build failed");
await copyFile(new URL("./src/embed.js", import.meta.url), new URL("./dist/embed.js", import.meta.url));
