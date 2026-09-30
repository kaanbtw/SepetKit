import * as Alchemy from "alchemy";
import * as Cloudflare from "alchemy/Cloudflare";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

export default Alchemy.Stack(
  "Sepet",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const database = yield* Cloudflare.D1.Database("AuthDB", {
      migrationsDir: "./drizzle",
    });
    const site = yield* Cloudflare.Website.StaticSite("Website", {
      command: "bun run build",
      outdir: "dist",
      main: "./src/worker.ts",
      assets: {
        runWorkerFirst: true,
        notFoundHandling: "single-page-application",
      },
      env: {
        DB: database,
        EMBED_RATE_LIMIT: Cloudflare.RateLimit("EmbedBeacon", {
          namespaceId: 87653421,
          simple: { limit: 300, period: 60 },
        }),
        AUTH_ORIGIN: Cloudflare.Worker.URL,
        BETTER_AUTH_SECRET: yield* Config.redacted("BETTER_AUTH_SECRET"),
        LOCAL_TEST_ACCOUNT: "0",
      },
    });
    return { url: site.url };
  }),
);
