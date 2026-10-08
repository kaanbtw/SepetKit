import * as Alchemy from "alchemy";
import * as Cloudflare from "alchemy/Cloudflare";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

export default Alchemy.Stack(
  "Sepet",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const appEnvironment = yield* Config.string("APP_ENV").pipe(Config.withDefault("local"));
    if (appEnvironment !== "production" && appEnvironment !== "staging") throw new TypeError("APP_ENV must be staging or production for Alchemy deployment");
    const database = yield* Cloudflare.D1.Database("AuthDB", {
      migrationsDir: "./drizzle",
    });
    const site = yield* Cloudflare.Website.StaticSite("Website", {
      command: "bun run build",
      outdir: "dist",
      main: "./apps/api/src/worker.ts",
      compatibility: { date: "2026-09-29", flags: ["nodejs_compat"] },
      crons: ["*/5 * * * *"],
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
        CHECKOUT_RATE_LIMIT: Cloudflare.RateLimit("CheckoutAdmission", {
          namespaceId: 87653422,
          simple: { limit: 10, period: 60 },
        }),
        ORDER_STATUS_RATE_LIMIT: Cloudflare.RateLimit("OrderStatus", {
          namespaceId: 87653423,
          simple: { limit: 60, period: 60 },
        }),
        AUTH_RATE_LIMIT: Cloudflare.RateLimit("Authentication", {
          namespaceId: 87653424,
          simple: { limit: 5, period: 60 },
        }),
        AUTH_ORIGIN: Cloudflare.Worker.URL,
        BETTER_AUTH_SECRET: yield* Config.redacted("BETTER_AUTH_SECRET"),
        APP_ENV: appEnvironment,
        ALLOW_LIVE_PAYMENTS: yield* Config.string("ALLOW_LIVE_PAYMENTS").pipe(Config.withDefault("0")),
        RESEND_API_KEY: yield* Config.redacted("RESEND_API_KEY"),
        RESEND_WEBHOOK_SECRET: yield* Config.redacted("RESEND_WEBHOOK_SECRET"),
        RESEND_FROM_EMAIL: yield* Config.string("RESEND_FROM_EMAIL"),
        RESEND_FROM_NAME: "SepetKit",
        PAYMENT_CREDENTIALS_ENCRYPTION_KEY: yield* Config.redacted("PAYMENT_CREDENTIALS_ENCRYPTION_KEY"),
        PAYMENT_CREDENTIALS_KEY_VERSION: yield* Config.string("PAYMENT_CREDENTIALS_KEY_VERSION").pipe(Config.withDefault("1")),
        PAYMENT_CREDENTIALS_PREVIOUS_KEYS: yield* Config.redacted("PAYMENT_CREDENTIALS_PREVIOUS_KEYS").pipe(Config.withDefault(Redacted.make("{}"))),
        LOCAL_TEST_ACCOUNT: "0",
      },
    });
    return { url: site.url };
  }),
);
