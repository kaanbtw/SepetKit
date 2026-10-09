import { fileURLToPath } from "node:url";
import { join } from "node:path";

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));
const webRoot = join(repositoryRoot, "apps/web");
const landingRoot = join(repositoryRoot, "apps/landing");
const smokeRoot = join(repositoryRoot, ".wrangler/smoke");

export const repositoryPaths = Object.freeze({
  repositoryRoot,
  webRoot,
  webConfigFile: join(webRoot, "vite.config.ts"),
  landingRoot,
  landingConfigFile: join(landingRoot, "vite.config.ts"),
  contractsRoot: join(repositoryRoot, "packages/contracts"),
  nodeModulesRoot: join(repositoryRoot, "node_modules"),
  webAssetsRoot: join(webRoot, "dist"),
  landingAssetsRoot: join(landingRoot, "dist"),
  embedAssetsRoot: join(repositoryRoot, "packages/embed/dist"),
  assetsRoot: join(repositoryRoot, "dist"),
  migrationsRoot: join(repositoryRoot, "drizzle"),
  wranglerConfig: join(repositoryRoot, "wrangler.dev.jsonc"),
  manualSecretFile: join(repositoryRoot, ".dev.vars"),
  demoStateDirectory: join(repositoryRoot, ".wrangler/local-demo"),
  demoWorkerPath: join(repositoryRoot, ".wrangler/local-demo-bundle/worker.js"),
  smokeRoot,
  nativeWorkerPath: join(smokeRoot, "worker.js"),
  otpFixtureFile: join(smokeRoot, "otp-fixture.json"),
  paymentCredentialsFixtureFile: join(smokeRoot, "payment-credentials-fixture.json"),
  paytrFixtureFile: join(smokeRoot, "paytr-fixture.json"),
});
