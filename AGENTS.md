# Project context

## Product

- Sepet is a lightweight e-commerce layer that lets merchants sell through an existing website without rebuilding it.
- A merchant maps products and existing "buy" buttons from their site in a dashboard, connects a payment account, and adds a small integration to the site.
- The intended result is an on-site cart, checkout, and payment flow.
- Sepet is not a website builder, inventory or shipping system, or full e-commerce platform. Its purpose is to add selling capability to an existing site.

## Current state

- The app now has username/password authentication via Better Auth, Cloudflare D1, and Drizzle. Cart, checkout, payments, and the merchant dashboard are not implemented.
- `bun run dev` applies local D1 migrations and starts a same-origin Worker at `http://127.0.0.1:8787`. It requires an ignored `.dev.vars` file with `BETTER_AUTH_SECRET`. See `README.md` for setup and the local-only `test/test` seed command.
- `src/worker.ts` owns the HTTP boundary. `src/auth.ts` configures Better Auth; `src/db/schema.ts` and `drizzle/` own the database schema. Keep the seeded weak test credential out of production.
