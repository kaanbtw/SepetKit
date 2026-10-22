import { copyFile, lstat, mkdir, readdir, realpath, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { repositoryPaths } from "./repository-paths";

const hostedDemo = process.argv.includes("--dev");
const assetsRoot = hostedDemo ? join(repositoryPaths.repositoryRoot, "dist-dev") : repositoryPaths.assetsRoot;
const webAssetsRoot = hostedDemo ? join(repositoryPaths.webRoot, "dist-dev") : repositoryPaths.webAssetsRoot;

const embedFiles = ["embed.js", "cart-appearance.js", "cart-view.js"];
const requiredFiles = [
  "index.html", "theme.js", "_headers", "test-store.html",
  "landing/index.html", "landing/theme.js",
  ...embedFiles,
  "fonts/inter-latin-400-normal.woff2", "fonts/inter-latin-500-normal.woff2",
  "fonts/inter-latin-ext-400-normal.woff2", "fonts/inter-latin-ext-500-normal.woff2",
  "fonts/LICENSE", "fonts/GEIST-OFL.txt",
  "demo-store/styles.css", "demo-store/images/living-room.jpg",
  "demo-store/images/chair.jpg", "demo-store/images/lamp.jpg",
  "demo-store/images/ceramics.jpg", "demo-store/images/cup.jpg",
];
const names = new Set<string>();
const files = new Map<string, string>();

function isWithin(root: string, path: string): boolean {
  const offset = relative(root, path);
  return offset === "" || offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset);
}

async function collect(root: string, path: string, name: string, ancestors: Set<string>): Promise<void> {
  const canonical = await realpath(path);
  if (!isWithin(root, canonical)) throw new Error(`Asset symlink escapes its producer: ${path}`);
  const metadata = await lstat(canonical);
  if (name && names.has(name)) throw new Error(`Asset producers collide at ${name}`);
  if (name) names.add(name);
  if (metadata.isDirectory()) {
    if (ancestors.has(canonical)) throw new Error(`Asset symlink cycle at ${path}`);
    ancestors.add(canonical);
    try {
      for (const child of (await readdir(canonical)).sort()) {
        await collect(root, join(canonical, child), name ? `${name}/${child}` : child, ancestors);
      }
    } finally {
      ancestors.delete(canonical);
    }
  } else if (metadata.isFile()) {
    files.set(name, canonical);
  } else {
    throw new Error(`Unsupported generated asset: ${path}`);
  }
}

for (const { root, prefix } of [
  { root: webAssetsRoot, prefix: "" },
  { root: repositoryPaths.embedAssetsRoot, prefix: "" },
  { root: repositoryPaths.landingAssetsRoot, prefix: "landing" },
]) {
  if ((await lstat(root)).isSymbolicLink()) throw new Error(`Asset producer root must not be a symlink: ${root}`);
  await collect(root, root, prefix, new Set());
}
const producedEmbedFiles = (await readdir(repositoryPaths.embedAssetsRoot)).sort();
if (producedEmbedFiles.join(",") !== [...embedFiles].sort().join(",")) {
  throw new Error("Embed producer must contain exactly the three stable SDK scripts");
}
for (const name of requiredFiles) {
  if (!files.has(name)) throw new Error(`Required generated asset is missing: ${name}`);
}

await rm(assetsRoot, { recursive: true, force: true });
await mkdir(assetsRoot, { recursive: true });
for (const [name, source] of files) {
  const destination = join(assetsRoot, name);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(source, destination);
}
