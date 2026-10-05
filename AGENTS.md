# Project context

## Product

- SepetKit is a lightweight e-commerce layer that lets merchants sell through an existing website without rebuilding it.
- A merchant maps products and existing "buy" buttons from their site in a dashboard, connects a payment account, and adds a small integration to the site.
- SepetKit only maps existing merchant buttons or links to products. It never creates, inserts, or restyles product buttons. Its own cart launcher remains part of the integration.
- The intended result is an on-site cart, checkout, and payment flow.
- SepetKit is not a website builder, inventory or shipping system, or full e-commerce platform. Its purpose is to add selling capability to an existing site.

## Current state

- The app has Better Auth email OTP, controlled legacy password-proof email attachment, owner memberships and multistore dashboards, paginated draft/live catalogs, mapping-only site editing, atomic publication/rollback, and a persistent customizable cart. Guest checkout, immutable orders, encrypted store PayTR credentials, signed callbacks and leased Resend notifications are implemented. Real PayTR/Resend staging acceptance is separate from simulated-provider native Worker tests.
- `bun run dev` applies local D1 migrations and starts the same-origin Worker at `http://127.0.0.1:8787`. Configure ignored `.dev.vars` using `.dev.vars.example`; real OTP needs Resend. See `README.md` for setup, native acceptance and the local-only legacy `test/test` seed.
- `src/worker.ts` owns the HTTP boundary. `src/auth.ts` configures Better Auth; `src/db/schema.ts` and `drizzle/` own the database schema. Keep the seeded weak test credential out of production.
- The user grants standing approval to deploy verified application changes to the existing production Worker after each change. Build and exercise the changed behavior before deployment, then verify the deployed page. Preserve existing Worker/D1 identities, secrets, and disabled live payments. This approval does not cover destructive database changes, new infrastructure, DNS changes, enabling live payments, or real-money tests.
