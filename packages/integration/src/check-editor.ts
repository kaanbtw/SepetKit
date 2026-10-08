import assert from "node:assert/strict";
import { file } from "bun";
import type { DraftSummary, EditorPublishResponse, EditorReadResponse, EditorSessionResponse, LivePublication, Binding } from "@sepetkit/contracts/editor-document";
import type { ProductCommandResponse, ProductPage } from "@sepetkit/contracts/catalog";
import type { MerchantView } from "@sepetkit/contracts/merchant";
import { signToken } from "@sepetkit/api/tooling/token";
import { createLocalAuthFixture } from "./auth-fixture";
import { repositoryPaths } from "./repository-paths";

const origin = "http://127.0.0.1:8787";
const siteOrigin = "http://localhost:8795";
type Account = Readonly<{ cookie: string; userId: string }>;
type Setup = Readonly<{ merchant: MerchantView; embedCode: string; draftSummary: DraftSummary }>;

async function request(path: string, body: unknown, account?: Account, requestOrigin = origin, method = "POST"): Promise<Response> {
  return fetch(`${origin}${path}`, {
    method,
    headers: { Origin: requestOrigin, "Content-Type": "application/json", ...(account ? { Cookie: account.cookie } : {}) },
    body: JSON.stringify(body),
  });
}

async function json<T>(response: Response, status: number): Promise<T> {
  assert.equal(response.status, status, await response.clone().text());
  return await response.json() as T;
}

async function publicResponse(installation: string, pathname = "/", cartProducts: readonly string[] = [], etag?: string): Promise<Response> {
  const [merchantId, token] = installation.split(":");
  assert.ok(merchantId && token);
  const url = new URL("/api/embed/read", origin);
  url.searchParams.set("merchantId", merchantId);
  url.searchParams.set("token", token);
  url.searchParams.set("pathname", pathname);
  if (cartProducts.length) url.searchParams.set("cartProducts", cartProducts.join(","));
  return fetch(url, { headers: { Origin: siteOrigin, ...(etag ? { "If-None-Match": etag } : {}) } });
}

async function publicView(installation: string): Promise<{ mode: string; live?: LivePublication }> {
  const value = await json<{ mode: string; live?: LivePublication }>(await publicResponse(installation), 200);
  assert.equal("draft" in value, false, "Public configuration never exposes the private draft");
  return value;
}

async function signedVariant(token: string, changes: Readonly<Record<string, unknown>>): Promise<string> {
  const encodedClaims = token.split(".")[1];
  assert.ok(encodedClaims);
  const claims: unknown = JSON.parse(Buffer.from(encodedClaims, "base64url").toString("utf8"));
  assert.ok(claims && typeof claims === "object" && !Array.isArray(claims));
  const variables = await file(repositoryPaths.manualSecretFile).text();
  const secret = /^BETTER_AUTH_SECRET=(.+)$/m.exec(variables)?.[1]?.trim().replace(/^["']|["']$/g, "");
  assert.ok(secret);
  const encoded = Buffer.from(JSON.stringify({ ...claims, ...changes })).toString("base64url");
  return `se1.${encoded}.${await signToken(`sepet-editor-v1:${encoded}`, secret)}`;
}

const owner = await createLocalAuthFixture({ origin });
const sessionResponse = await fetch(`${origin}/api/auth/get-session`, { headers: { Cookie: owner.cookie } });
const authenticated = await json<{ user: { id: string } }>(sessionResponse, 200);
assert.equal(authenticated.user.id, owner.userId, "The Worker accepts a real persisted signed Better Auth session");
const setup = await json<Setup>(await request("/api/merchants", { name: "Editor API check", websiteUrl: `${siteOrigin}/`, currency: "TRY" }, owner), 201);
const store = `/api/merchants/${setup.merchant.id}`;
const installationToken = /data-sepet-token="([0-9a-f]{64})"/.exec(setup.embedCode)?.[1];
assert.ok(installationToken);
const installation = `${setup.merchant.id}:${installationToken}`;
const grant = await json<EditorSessionResponse>(await request(`${store}/editor-session`, { siteRevision: setup.merchant.siteRevision, channelId: crypto.randomUUID() }, owner), 200);
const readBody = { token: grant.token, pathname: "/" };
let state = await json<EditorReadResponse>(await request(`${store}/editor/read`, readBody, owner), 200);
assert.equal((await publicView(installation)).mode, "hidden");
const untouched = await json<Setup>(await fetch(`${origin}${store}`, { headers: { Cookie: owner.cookie } }), 200);
assert.equal(untouched.merchant.lastSeenAt, null, "Read-only configuration never verifies installation");
const hiddenResponse = await publicResponse(installation);
const hiddenEtag = hiddenResponse.headers.get("ETag");
assert.match(hiddenEtag ?? "", /^"[0-9a-f]{64}"$/, "The live read route emits a strong validator even while hidden");
assert.equal(hiddenResponse.headers.get("Access-Control-Allow-Origin"), siteOrigin);
assert.match(hiddenResponse.headers.get("Access-Control-Expose-Headers") ?? "", /ETag/i);
assert.match(hiddenResponse.headers.get("Cache-Control") ?? "", /must-revalidate/);
assert.equal((await publicResponse(installation, "/", [], hiddenEtag ?? undefined)).status, 304);
const preflightUrl = new URL("/api/embed/read", origin);
preflightUrl.searchParams.set("merchantId", setup.merchant.id);
preflightUrl.searchParams.set("token", installationToken);
const preflight = await fetch(preflightUrl, { method: "OPTIONS", headers: { Origin: siteOrigin, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "If-None-Match" } });
assert.equal(preflight.status, 204);
assert.match(preflight.headers.get("Access-Control-Allow-Headers") ?? "", /If-None-Match/i);
assert.equal((await request(`${store}/editor/read`, readBody)).status, 401);
assert.equal((await request(`${store}/editor/read`, readBody, owner, siteOrigin)).status, 403);
assert.equal((await request(`${store}/editor/read`, { ...readBody, token: `${grant.token}x` }, owner)).status, 403);
const outsider = await createLocalAuthFixture({ origin });
assert.ok([403, 404].includes((await request(`${store}/editor/read`, readBody, outsider)).status), "A second tenant cannot use another tenant's editor grant");
const otherLogin = await createLocalAuthFixture({ origin, userId: owner.userId });
assert.equal((await request(`${store}/editor/read`, readBody, otherLogin)).status, 403, "Editor authority is bound to one login session, not merely the user");
const now = Date.now();
for (const changes of [
  { issuedAt: now - 10000, expiresAt: now - 1000 },
  { issuedAt: now + 60000, expiresAt: now + 120000 },
  { issuedAt: now, expiresAt: now + 900001 },
  { sessionId: crypto.randomUUID() },
]) {
  const token = await signedVariant(grant.token, changes);
  assert.equal((await request(`${store}/editor/read`, { token, pathname: "/" }, owner)).status, 403);
}

const created = await json<ProductCommandResponse>(await request(`${store}/products`, { expectedDraftRevision: state.draft.revision, product: { name: "Seramik kupa", priceMinor: 12500, status: "active" } }, owner), 201);
const productId = created.item.id;
const binding: Binding = { kind: "existing", id: crypto.randomUUID(), productId, target: { pathname: "/", selector: "#buy-button" } };
state = await json<EditorReadResponse>(await request(`${store}/editor/read`, readBody, owner), 200);
for (const bindings of [
  [binding, binding],
  [{ ...binding, kind: "inserted" }],
]) {
  assert.equal((await request(`${store}/editor/save`, { ...readBody, expectedDraftRevision: state.draft.revision, bindings }, owner)).status, 400, "Duplicate targets and inserted buttons are rejected");
}
assert.equal((await request(`${store}/editor/save`, { ...readBody, expectedDraftRevision: state.draft.revision, bindings: [{ ...binding, productId: crypto.randomUUID() }] }, owner)).status, 409, "Mappings cannot reference an unowned product");
assert.equal((await request(`${store}/editor/save`, { ...readBody, expectedDraftRevision: state.draft.revision, bindings: [], document: state.draft.document }, owner)).status, 400, "Mapping commands cannot replace the product catalog");
state = await json<EditorReadResponse>(await request(`${store}/editor/save`, { ...readBody, expectedDraftRevision: state.draft.revision, bindings: [binding] }, owner), 200);
const firstRevision = state.draft.revision;
assert.equal((await request(`${store}/editor/publish`, { ...readBody, expectedDraftRevision: firstRevision }, owner)).status, 409, "An unverified site cannot publish");
const heartbeatResponse = await fetch(`${origin}/api/embed/seen`, { method: "POST", headers: { Origin: siteOrigin, "Content-Type": "text/plain" }, body: installation });
assert.equal(heartbeatResponse.headers.get("Access-Control-Allow-Origin"), siteOrigin);
assert.deepEqual(await json(heartbeatResponse, 200), { ok: true }, "The installation beacon acknowledges without returning configuration");
await json(await request(`${store}/verify`, {}, owner), 200);
const firstPublication = await json<EditorPublishResponse>(await request(`${store}/editor/publish`, { ...readBody, expectedDraftRevision: firstRevision }, owner), 200);
assert.equal((await publicView(installation)).live?.document.products.find(product => product.id === productId)?.priceMinor, 12500);
assert.equal((await publicResponse(installation, "/", [], hiddenEtag ?? undefined)).status, 200, "Publication cannot reuse a hidden validator");
const publishedResponse = await publicResponse(installation);
const publishedEtag = publishedResponse.headers.get("ETag");
assert.ok(publishedEtag);
assert.equal((await publicResponse(installation, "/", [], publishedEtag)).status, 304);
assert.equal((await publicResponse(installation, "/other", [], publishedEtag)).status, 200, "A different path has a distinct representation validator");
assert.equal((await publicResponse(installation, "/", [productId], publishedEtag)).status, 200, "Requested cart product identity is part of the validator scope");
const wrongTokenUrl = new URL(preflightUrl);
wrongTokenUrl.searchParams.set("token", "0".repeat(64));
assert.equal((await fetch(wrongTokenUrl, { headers: { Origin: siteOrigin, "If-None-Match": publishedEtag } })).status, 404, "An ETag never bypasses installation authorization");
assert.equal((await fetch(preflightUrl, { headers: { Origin: "http://localhost:8799", "If-None-Match": publishedEtag } })).status, 404, "An ETag never bypasses the actual merchant origin");
assert.equal((await publicResponse(installation, "/", Array.from({ length: 51 }, () => crypto.randomUUID()))).status, 400, "Requested cart IDs are bounded");

const changed = await json<ProductCommandResponse>(await request(`${store}/products/${productId}`, { expectedDraftRevision: firstRevision, product: { name: "Seramik kupa <3", priceMinor: 15000 } }, owner, origin, "PATCH"), 200);
assert.equal((await publicView(installation)).live?.document.products.find(product => product.id === productId)?.priceMinor, 12500, "Draft price mutations do not leak into the live catalog");
const newerSearch = await json<ProductPage>(await fetch(`${origin}${store}/products?q=Seramik&sort=price`, { headers: { Cookie: owner.cookie } }), 200);
assert.equal(newerSearch.revision, changed.revision, "Search sees a newer catalog without changing the opened edit's baseline");
assert.equal((await request(`${store}/products/${productId}`, { expectedDraftRevision: firstRevision, product: { name: "Original form edit", priceMinor: created.item.priceMinor, imageUrl: created.item.imageUrl, status: created.item.status } }, owner, origin, "PATCH")).status, 409);
assert.equal((await json<ProductPage>(await fetch(`${origin}${store}/products?q=Seramik`, { headers: { Cookie: owner.cookie } }), 200)).items[0]?.priceMinor, 15000, "A pinned old form cannot overwrite another editor's price after search");
assert.equal((await request(`${store}/products/${productId}`, { expectedDraftRevision: firstRevision, product: { priceMinor: 9000 } }, owner, origin, "PATCH")).status, 409, "Stale product writes cannot roll back the draft");
const repeat = await json<EditorPublishResponse>(await request(`${store}/editor/publish`, { ...readBody, expectedDraftRevision: firstRevision }, owner), 200);
assert.equal(repeat.live.publishedAt, firstPublication.live.publishedAt);
assert.equal(repeat.live.document.products.find(product => product.id === productId)?.priceMinor, 12500, "A publication retry does not accidentally publish a newer draft");
const secondPublication = await json<EditorPublishResponse>(await request(`${store}/editor/publish`, { ...readBody, expectedDraftRevision: changed.revision }, owner), 200);
assert.equal(secondPublication.live.document.products.find(product => product.id === productId)?.priceMinor, 15000);
assert.equal((await publicResponse(installation, "/", [], publishedEtag)).status, 200, "A newer publication changes the validator");

const page = await json<ProductPage>(await fetch(`${origin}${store}/products?q=${encodeURIComponent("Seramik")}&limit=1`, { headers: { Cookie: owner.cookie } }), 200);
assert.equal(page.items[0]?.id, productId, "The paginated product search finds the edited product");
const foreignProduct = await request(`/api/merchants/${crypto.randomUUID()}/products/${productId}`, { expectedDraftRevision: changed.revision, product: { priceMinor: 1 } }, owner, origin, "PATCH");
assert.ok([403, 404].includes(foreignProduct.status));
const rivalWrites = await Promise.all(["First writer", "Second writer"].map(name => request(`${store}/products/${productId}`, { expectedDraftRevision: changed.revision, product: { name } }, owner, origin, "PATCH")));
assert.deepEqual(rivalWrites.map(response => response.status).sort(), [200, 409], "Exactly one concurrent catalog mutation wins");
assert.equal((await publicView(installation)).live?.document.products.find(product => product.id === productId)?.priceMinor, 15000);
let current = await json<Setup>(await fetch(`${origin}${store}`, { headers: { Cookie: owner.cookie } }), 200);
const usdSettings = await json<Setup>(await request(store, { expectedDraftRevision: current.merchant.draftRevision, name: "USD draft shop", websiteUrl: `${siteOrigin}/`, currency: "USD" }, owner, origin, "PATCH"), 200);
assert.equal(usdSettings.merchant.currency, "USD");
assert.equal((await publicView(installation)).live?.document.currency, "TRY", "Settings metadata remains draft-only");
const usdPublication = await json<Setup>(await request(`${store}/publish`, { siteRevision: usdSettings.merchant.siteRevision, expectedDraftRevision: usdSettings.merchant.draftRevision }, owner), 200);
assert.equal((await publicView(installation)).live?.document.currency, "USD", "The settings publication action publishes metadata atomically");
assert.equal((await request(`${store}/rollback`, { siteRevision: usdPublication.merchant.siteRevision, expectedDraftRevision: usdSettings.merchant.draftRevision - 1, publicationRevision: firstRevision }, owner)).status, 409, "A stale rollback cannot change merchant currency");
assert.equal((await json<Setup>(await fetch(`${origin}${store}`, { headers: { Cookie: owner.cookie } }), 200)).merchant.currency, "USD");
current = await json<Setup>(await request(`${store}/rollback`, { siteRevision: usdPublication.merchant.siteRevision, expectedDraftRevision: usdPublication.merchant.draftRevision, publicationRevision: firstRevision }, owner), 200);
assert.equal(current.merchant.currency, "TRY");
assert.equal(current.merchant.name, setup.merchant.name);
state = await json<EditorReadResponse>(await request(`${store}/editor/read`, readBody, owner), 200);
assert.equal(state.draft.document.currency, current.merchant.currency);
assert.equal(state.live.document.currency, current.merchant.currency);
assert.equal((await publicView(installation)).live?.document.currency, current.merchant.currency, "Rollback merchant, draft, live and public currencies agree");
assert.equal((await publicView(installation)).live?.document.products.find(product => product.id === productId)?.priceMinor, 12500);
const sibling = await json<Setup>(await request("/api/merchants", { name: "Owner second store", websiteUrl: `${siteOrigin}/`, currency: "EUR" }, owner), 201);
const siblingStore = `/api/merchants/${sibling.merchant.id}`;
const siblingItem = await json<ProductCommandResponse>(await request(`${siblingStore}/products`, { expectedDraftRevision: sibling.draftSummary.draftRevision, product: { name: "Other tenant item", priceMinor: 500 } }, owner), 201);
assert.equal((await request(`${store}/products/${siblingItem.item.id}`, { expectedDraftRevision: current.draftSummary.draftRevision, product: { priceMinor: 1 } }, owner, origin, "PATCH")).status, 404, "One owner still cannot mix product IDs across stores");
const stores = await json<{ merchants: MerchantView[] }>(await fetch(`${origin}/api/merchants`, { headers: { Cookie: owner.cookie } }), 200);
assert.ok(stores.merchants.some(merchant => merchant.id === setup.merchant.id) && stores.merchants.some(merchant => merchant.id === sibling.merchant.id));
const extra = await json<ProductCommandResponse>(await request(`${siblingStore}/products`, { expectedDraftRevision: siblingItem.revision, product: { name: "Other tenant item B", priceMinor: 600 } }, owner), 201);
const firstPage = await json<ProductPage>(await fetch(`${origin}${siblingStore}/products?channel=draft&limit=1&sort=name`, { headers: { Cookie: owner.cookie } }), 200);
assert.equal(firstPage.items.length, 1);
assert.ok(firstPage.nextCursor);
const nextUrl = new URL(`${siblingStore}/products`, origin);
nextUrl.searchParams.set("channel", "draft"); nextUrl.searchParams.set("limit", "1"); nextUrl.searchParams.set("sort", "name"); nextUrl.searchParams.set("cursor", firstPage.nextCursor);
const nextPage = await json<ProductPage>(await fetch(nextUrl, { headers: { Cookie: owner.cookie } }), 200);
assert.equal(nextPage.items[0]?.id, extra.item.id);
assert.equal(nextPage.nextCursor, null);
const removed = await json<ProductCommandResponse>(await request(`${siblingStore}/products/${extra.item.id}`, { expectedDraftRevision: extra.revision }, owner, origin, "DELETE"), 200);
assert.equal(removed.item.status, "archived");
assert.equal((await fetch(nextUrl, { headers: { Cookie: owner.cookie } })).status, 409, "Catalog changes invalidate pagination cursors");

const away = await json<Setup>(await request(store, { expectedDraftRevision: current.draftSummary.draftRevision, name: "Renamed draft shop", websiteUrl: "http://localhost:8796/", currency: "TRY" }, owner, origin, "PATCH"), 200);
assert.equal(away.merchant.siteRevision, setup.merchant.siteRevision + 1);
assert.equal((await request(`${store}/editor/read`, readBody, owner)).status, 409);
assert.equal((await publicResponse(installation, "/", [], publishedEtag)).status, 404, "Changing origin invalidates the old installation before conditional handling");
const returned = await json<Setup>(await request(store, { expectedDraftRevision: away.draftSummary.draftRevision, name: "Renamed draft shop", websiteUrl: `${siteOrigin}/`, currency: "TRY" }, owner, origin, "PATCH"), 200);
assert.equal(returned.merchant.siteRevision, setup.merchant.siteRevision + 2);
assert.equal((await request(`${store}/editor/read`, readBody, owner)).status, 409, "Origin A-B-A never revives an old editor grant");
assert.equal((await publicResponse(installation, "/", [], publishedEtag)).status, 200, "Origin A-B-A cannot revive the old publication validator");
const fresh = await json<EditorSessionResponse>(await request(`${store}/editor-session`, { siteRevision: returned.merchant.siteRevision, channelId: crypto.randomUUID() }, owner), 200);
state = await json<EditorReadResponse>(await request(`${store}/editor/read`, { token: fresh.token, pathname: "/" }, owner), 200);
const retained = await json<ProductPage>(await fetch(`${origin}${store}/products?q=Seramik`, { headers: { Cookie: owner.cookie } }), 200);
assert.equal(retained.items[0]?.id, productId, "Changing a site origin preserves private product identity");
assert.deepEqual(state.draft.document.bindings, [], "Changing an origin invalidates DOM mappings");
assert.deepEqual(state.live.document.products, [], "Origin A-B-A does not revive the old public catalog");
await json(await request("/api/auth/sign-out", {}, owner), 200);
assert.equal((await request(`${store}/editor/read`, { token: fresh.token, pathname: "/" }, owner)).status, 401, "Logout revokes otherwise valid editor authority");
console.log("PASS: real session authority, tenant/session-bound editor grants, mapping-only writes, draft/live price isolation, CAS races, idempotent publication, scoped product search, origin A-B-A invalidation and logout revocation");
