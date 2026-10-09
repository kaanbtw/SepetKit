import assert from "node:assert/strict";
import { file } from "bun";
import type { AppearanceSnapshot, CartAppearance } from "@sepetkit/contracts/cart-appearance";
import type { Binding, DraftSummary, EditorPublishResponse, EditorReadResponse, EditorSessionResponse, LivePublication } from "@sepetkit/contracts/editor-document";
import type { ProductCommandResponse, ProductPage } from "@sepetkit/contracts/catalog";
import type { MerchantView } from "@sepetkit/contracts/merchant";
import { signToken } from "@sepetkit/api/tooling/token";
import { createLocalAuthFixture } from "./auth-fixture";
import { repositoryPaths } from "./repository-paths";

const origin = "http://127.0.0.1:8787";
const siteOrigin = "http://localhost:8796";
type Account = Readonly<{ cookie: string; userId: string }>;
type Setup = Readonly<{ merchant: MerchantView; embedCode: string; draftSummary: DraftSummary }>;
type PublicView = Readonly<{ mode: string; live: LivePublication; cartAppearance: AppearanceSnapshot; checkoutEnabled: boolean; providerReady: boolean }>;

async function request(path: string, body: unknown, account?: Account, requestOrigin = origin, method = "POST"): Promise<Response> {
  return fetch(`${origin}${path}`, {
    method,
    headers: { Origin: requestOrigin, "Content-Type": "application/json", ...(account ? { Cookie: account.cookie } : {}) },
    body: JSON.stringify(body),
  });
}

async function json<T>(response: Response, expected: number, scenario: string): Promise<T> {
  assert.equal(response.status, expected, `${scenario}: ${await response.clone().text()}`);
  return await response.json() as T;
}

async function getAppearance(account: Account, merchantId: string): Promise<AppearanceSnapshot> {
  const snapshot = await json<AppearanceSnapshot>(await fetch(`${origin}/api/merchants/${merchantId}/cart-appearance`, { headers: { Cookie: account.cookie } }), 200, "Owner reads independently persisted appearance");
  assert.equal(snapshot.merchantId, merchantId, "The scoped response belongs to the selected store");
  return snapshot;
}

async function publicResponse(installation: string, options: { requestOrigin?: string; preview?: string; etag?: string; cartProducts?: readonly string[]; pathname?: string } = {}): Promise<Response> {
  const url = new URL("/api/embed/read", origin);
  url.searchParams.set("pathname", options.pathname ?? "/");
  if (options.cartProducts?.length) url.searchParams.set("cartProducts", options.cartProducts.join(","));
  const headers = { Origin: options.requestOrigin ?? siteOrigin, ...(options.etag ? { "If-None-Match": options.etag } : {}) };
  if (options.preview !== undefined) return fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: `${installation}:${options.preview}` });
  const [merchantId, token] = installation.split(":");
  assert.ok(merchantId && token);
  url.searchParams.set("merchantId", merchantId); url.searchParams.set("token", token);
  return fetch(url, { headers });
}

async function publicView(installation: string, options: { requestOrigin?: string; preview?: string } = {}): Promise<PublicView> {
  const value = await json<PublicView>(await publicResponse(installation, options), 200, "Authorized public snapshot");
  assert.equal("draft" in value, false, "Appearance never exposes unpublished products");
  return value;
}

async function readEditor(account: Account, store: string, token: string): Promise<EditorReadResponse> {
  return json<EditorReadResponse>(await request(`${store}/editor/read`, { token, pathname: "/" }, account), 200, "Read path-scoped product state");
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
const authenticated = await json<{ user: { id: string } }>(await fetch(`${origin}/api/auth/get-session`, { headers: { Cookie: owner.cookie } }), 200, "Accept real signed persisted local session");
assert.equal(authenticated.user.id, owner.userId);
const setup = await json<Setup>(await request("/api/merchants", { name: "Cart appearance check", websiteUrl: `${siteOrigin}/`, currency: "TRY" }, owner), 201, "Create a hidden merchant");
const merchantId = setup.merchant.id;
const store = `/api/merchants/${merchantId}`;
const installToken = /data-sepet-token="([0-9a-f]{64})"/.exec(setup.embedCode)?.[1];
assert.ok(installToken);
const installation = `${merchantId}:${installToken}`;
let appearance = await getAppearance(owner, merchantId);
const legacyAppearance = { version: appearance.appearance.version, theme: appearance.appearance.theme, accent: appearance.appearance.accent, radius: appearance.appearance.radius, position: appearance.appearance.position, launcherLabel: appearance.appearance.launcherLabel };
const legacyNoOp = await json<AppearanceSnapshot>(await request(`${store}/cart-appearance`, { expectedRevision: appearance.revision, appearance: legacyAppearance }, owner), 200, "Legacy sparse defaults are a semantic no-op");
assert.deepEqual(legacyNoOp, appearance, "Legacy shape preserves appearance CAS revision");
const hidden = await publicResponse(installation);
const hiddenEtag = hidden.headers.get("ETag");
assert.ok(hiddenEtag);
const customized: CartAppearance = { ...appearance.appearance, theme: "light", accent: "#c6ff00", radius: 0, position: "bottom-left", launcherLabel: "Çantam", width: 480, fontSize: 18, fontWeight: 500, density: "spacious", shadow: "soft", surfaceColor: "#ffffff", textColor: "#232323", mutedColor: "#666666", borderColor: "#dddddd", cartTitle: "Çantam", checkoutLabel: "Siparişi tamamla", emptyMessage: "Henüz ürün yok.", showImages: true, launcherSize: "large", launcherStyle: "outline", showLauncherCount: false };
appearance = await json<AppearanceSnapshot>(await request(`${store}/cart-appearance`, { expectedRevision: appearance.revision, appearance: customized }, owner), 200, "Save appearance without publication");
assert.equal((await publicView(installation)).mode, "hidden", "Cosmetics do not activate a hidden store");
assert.equal((await publicResponse(installation, { etag: hiddenEtag })).status, 200, "Hidden appearance changes invalidate scoped metadata");
const preview = await json<{ previewUrl: string }>(await request(`${store}/preview`, { siteRevision: setup.merchant.siteRevision }, owner), 200, "Issue authorized preview");
const previewToken = new URL(preview.previewUrl).searchParams.get("commerce_preview");
assert.ok(previewToken);
const previewResponse = await publicResponse(installation, { preview: previewToken, etag: hiddenEtag });
assert.equal(previewResponse.headers.get("Cache-Control"), "no-store");
assert.equal(previewResponse.headers.get("ETag"), null, "Preview never provides a cache validator");
const previewView = await json<PublicView>(previewResponse, 200, "Preview ignores a live conditional validator");
assert.equal(previewView.mode, "preview");
assert.deepEqual(previewView.cartAppearance, appearance);
assert.equal(previewView.checkoutEnabled, false, "A preview capability never authorizes payment");
assert.equal((await publicView(installation, { preview: "invalid" })).mode, "hidden", "Invalid preview cannot fall back to cached live data");
const beforeSeen = await json<Setup>(await fetch(`${origin}${store}`, { headers: { Cookie: owner.cookie } }), 200, "Inspect installation tracking");
assert.equal(beforeSeen.merchant.lastSeenAt, null, "Live reads and previews never mutate installation tracking");
await json(await fetch(`${origin}/api/embed/seen`, { method: "POST", headers: { Origin: siteOrigin, "Content-Type": "text/plain" }, body: installation }), 200, "Track installation explicitly");
await json(await request(`${store}/verify`, {}, owner), 200, "Verify installation");
const grant = await json<EditorSessionResponse>(await request(`${store}/editor-session`, { siteRevision: setup.merchant.siteRevision, channelId: crypto.randomUUID() }, owner), 200, "Issue product editor session");
let productState = await readEditor(owner, store, grant.token);
const created = await json<ProductCommandResponse>(await request(`${store}/products`, { expectedDraftRevision: productState.draft.revision, product: { name: "Published vase", priceMinor: 12000 } }, owner), 201, "Create one relational product");
const publishedProduct = created.item;
const binding: Binding = { kind: "existing", id: crypto.randomUUID(), productId: publishedProduct.id, target: { pathname: "/", selector: "#buy-vase" } };
productState = await json<EditorReadResponse>(await request(`${store}/editor/save`, { token: grant.token, pathname: "/", expectedDraftRevision: created.revision, bindings: [binding] }, owner), 200, "Map an existing merchant button only");
const firstPublication = await json<EditorPublishResponse>(await request(`${store}/editor/publish`, { token: grant.token, pathname: "/", expectedDraftRevision: productState.draft.revision }, owner), 200, "Publish product through editor");
const originalLive = firstPublication.live;
const liveResponse = await publicResponse(installation);
const liveEtag = liveResponse.headers.get("ETag");
assert.ok(liveEtag);
assert.equal((await publicResponse(installation, { etag: liveEtag })).status, 304);
const seenAt = (await json<Setup>(await fetch(`${origin}${store}`, { headers: { Cookie: owner.cookie } }), 200, "Read last seen timestamp")).merchant.lastSeenAt;
await publicResponse(installation, { etag: liveEtag });
assert.equal((await json<Setup>(await fetch(`${origin}${store}`, { headers: { Cookie: owner.cookie } }), 200, "Recheck tracking after conditional GET")).merchant.lastSeenAt, seenAt);
const simultaneousAppearance: CartAppearance = { ...appearance.appearance, radius: 24, accent: "#ffffff", launcherLabel: "Sepetim" };
const [productResponse, appearanceResponse] = await Promise.all([
  request(`${store}/products/${publishedProduct.id}`, { expectedDraftRevision: productState.draft.revision, product: { name: "Unpublished replacement", priceMinor: 99999 } }, owner, origin, "PATCH"),
  request(`${store}/editor/appearance-save`, { token: grant.token, pathname: "/", expectedRevision: appearance.revision, appearance: simultaneousAppearance }, owner),
]);
const pending = await json<ProductCommandResponse>(productResponse, 200, "Concurrent single-product draft write succeeds");
const pendingProduct = pending.item;
const savedAppearanceState = await json<EditorReadResponse>(appearanceResponse, 200, "Editor appearance revision remains independent of product draft writes");
appearance = savedAppearanceState.cartAppearance;
assert.deepEqual(savedAppearanceState.live, originalLive, "Editor appearance save cannot publish a product draft");
assert.equal(savedAppearanceState.expiresAt, grant.expiresAt, "Appearance response retains the existing editor grant expiry");
assert.equal("token" in savedAppearanceState, false, "Appearance responses never expose the dashboard grant");
assert.equal((await publicResponse(installation, { etag: liveEtag })).status, 200, "Appearance changes cannot get an old 304");
const visible = await publicView(installation);
assert.equal(visible.mode, "live");
assert.deepEqual(visible.live, originalLive, "Appearance save never publishes pending prices or names");
assert.deepEqual(visible.cartAppearance, appearance);
const privateState = await readEditor(owner, store, grant.token);
assert.deepEqual(privateState.draft.document.products, [pendingProduct]);
assert.deepEqual(privateState.live, originalLive);
assert.deepEqual(privateState.cartAppearance, appearance);
const page = await json<ProductPage>(await fetch(`${origin}${store}/products?channel=draft&limit=1&q=Unpublished`, { headers: { Cookie: owner.cookie } }), 200, "Read actual paginated draft products");
assert.equal(page.items[0]?.id, pendingProduct.id);
assert.equal(page.nextCursor, null);
const same = await json<EditorReadResponse>(await request(`${store}/editor/appearance-save`, { token: grant.token, pathname: "/", expectedRevision: appearance.revision, appearance: appearance.appearance }, owner), 200, "Identical editor appearance save preserves every revision");
assert.deepEqual(same, privateState);
const raceResponses = await Promise.all([
  request(`${store}/editor/appearance-save`, { token: grant.token, pathname: "/", expectedRevision: appearance.revision, appearance: { ...appearance.appearance, accent: "#112233" } }, owner),
  request(`${store}/editor/appearance-save`, { token: grant.token, pathname: "/", expectedRevision: appearance.revision, appearance: { ...appearance.appearance, accent: "#aabbcc" } }, owner),
]);
assert.deepEqual(raceResponses.map(response => response.status).sort(), [200, 409], "Only one same-revision appearance write wins");
const winner = raceResponses.find(response => response.status === 200);
const loser = raceResponses.find(response => response.status === 409);
assert.ok(winner && loser);
const previous = appearance;
const winningState = await winner.json() as EditorReadResponse;
appearance = winningState.cartAppearance;
const conflict = await loser.json() as { error: string };
assert.deepEqual(conflict, { error: "stale_appearance" }, "Editor CAS conflict requires an explicit read rather than a forwarded snapshot");
assert.deepEqual(winningState.draft, privateState.draft, "Cosmetic CAS cannot advance or replace the product draft");
assert.deepEqual(winningState.live, originalLive);
assert.deepEqual((await readEditor(owner, store, grant.token)).cartAppearance, appearance, "Explicit editor read returns the CAS winner");
assert.equal(appearance.revision, previous.revision + 1);
assert.equal((await request(`${store}/cart-appearance`, { expectedRevision: previous.revision, appearance: appearance.appearance }, owner)).status, 409, "Even identical values cannot overwrite a stale revision");
assert.equal((await request(`${store}/editor/appearance-save`, { token: grant.token, pathname: "/", expectedRevision: previous.revision, appearance: appearance.appearance }, owner)).status, 409, "Identical cosmetics cannot bypass editor stale CAS");
assert.deepEqual(await getAppearance(owner, merchantId), appearance, "Rejected editor CAS preserves server state");

const malformed: readonly unknown[] = [
  { ...appearance.appearance, accent: "red;display:none" },
  { ...appearance.appearance, accent: "#fff" },
  { ...appearance.appearance, radius: -1 },
  { ...appearance.appearance, radius: 25 },
  { ...appearance.appearance, radius: 1.5 },
  { ...appearance.appearance, radius: "12" },
  { ...appearance.appearance, theme: "system" },
  { ...appearance.appearance, position: "top-left" },
  { ...appearance.appearance, version: 2 },
  { ...appearance.appearance, launcherLabel: "   " },
  { ...appearance.appearance, launcherLabel: "a\nb" },
  { ...appearance.appearance, launcherLabel: "x".repeat(41) },
  { ...appearance.appearance, width: 561 },
  { ...appearance.appearance, fontSize: 13 },
  { ...appearance.appearance, fontWeight: 600 },
  { ...appearance.appearance, showImages: "true" },
  { ...appearance.appearance, textColor: appearance.appearance.surfaceColor },
  { ...appearance.appearance, mutedColor: appearance.appearance.surfaceColor },
  { ...appearance.appearance, checkoutLabel: "x".repeat(41) },
  { ...appearance.appearance, css: "body{}" },
];
for (const invalid of malformed) assert.equal((await request(`${store}/cart-appearance`, { expectedRevision: appearance.revision, appearance: invalid }, owner)).status, 400, "Malformed styling is rejected without writes");
assert.equal((await request(`${store}/cart-appearance`, { expectedRevision: appearance.revision, appearance: appearance.appearance, extra: true }, owner)).status, 400);
assert.equal((await request(`${store}/cart-appearance`, { expectedRevision: appearance.revision, appearance: appearance.appearance, merchantId }, owner)).status, 400, "Store identity belongs to the scoped URL, not a body alias");
assert.equal((await request(`${store}/cart-appearance`, { expectedRevision: 1.5, appearance: appearance.appearance }, owner)).status, 400);
assert.equal((await request(`${store}/cart-appearance`, { expectedRevision: appearance.revision, appearance: appearance.appearance, extra: "x".repeat(5000) }, owner)).status, 413, "The actual 4096-byte configuration boundary rejects oversize writes");
assert.deepEqual(await getAppearance(owner, merchantId), appearance);
assert.equal((await request(`${store}/editor/appearance-save`, { token: grant.token, pathname: "/", expectedRevision: appearance.revision, appearance: appearance.appearance, extra: true }, owner)).status, 400, "Editor appearance envelope rejects unknown fields");
assert.equal((await request(`${store}/editor/appearance-save`, { token: grant.token, pathname: "/", expectedRevision: appearance.revision, appearance: { ...appearance.appearance, css: "body{}" } }, owner)).status, 400, "Editor uses the strict shared appearance schema");
assert.equal((await request(`${store}/editor/appearance-save`, { token: grant.token, pathname: "/", expectedRevision: 1.5, appearance: appearance.appearance }, owner)).status, 400);
const editorAppearanceBody = { token: grant.token, pathname: "/", expectedRevision: appearance.revision, appearance: customized };
assert.equal((await request(`${store}/editor/appearance-save`, { ...editorAppearanceBody, token: "invalid" }, owner)).status, 403);
assert.equal((await request(`${store}/editor/appearance-save`, editorAppearanceBody)).status, 401);
assert.equal((await request(`${store}/editor/appearance-save`, editorAppearanceBody, owner, siteOrigin)).status, 403, "The merchant site cannot use the dashboard-only mutation route");
const anotherSession = await createLocalAuthFixture({ origin, userId: owner.userId });
assert.equal((await request(`${store}/editor/appearance-save`, editorAppearanceBody, anotherSession)).status, 403, "A same-owner session cannot reuse another session's grant");
const now = Date.now();
for (const changes of [{ issuedAt: now - 1000, expiresAt: now - 1 }, { issuedAt: now + 1000, expiresAt: now + 2000 }, { sessionId: crypto.randomUUID() }]) {
  const token = await signedVariant(grant.token, changes);
  assert.equal((await request(`${store}/editor/appearance-save`, { ...editorAppearanceBody, token }, owner)).status, 403, "Signed expired, future, and wrong-session grants cannot mutate appearance");
}
assert.deepEqual(await getAppearance(owner, merchantId), appearance);
const outsider = await createLocalAuthFixture({ origin });
assert.ok([403, 404].includes((await fetch(`${origin}${store}/cart-appearance`, { headers: { Cookie: outsider.cookie } })).status), "Another tenant cannot read appearance");
assert.ok([403, 404].includes((await request(`${store}/cart-appearance`, { expectedRevision: appearance.revision, appearance: customized }, outsider)).status), "Another tenant cannot write appearance");
assert.equal((await request(`${store}/editor/appearance-save`, editorAppearanceBody, outsider)).status, 403, "Another tenant cannot mutate through an owner grant");
assert.equal((await request(`${store}/cart-appearance`, { expectedRevision: appearance.revision, appearance: customized })).status, 401);
assert.equal((await request(`${store}/cart-appearance`, { expectedRevision: appearance.revision, appearance: customized }, owner, siteOrigin)).status, 403);
const sibling = await json<Setup>(await request("/api/merchants", { name: "Independent appearance store", websiteUrl: `${siteOrigin}/`, currency: "EUR" }, owner), 201, "Create second store for same owner");
const siblingAppearance = await getAppearance(owner, sibling.merchant.id);
assert.equal((await request(`/api/merchants/${sibling.merchant.id}/editor/appearance-save`, editorAppearanceBody, owner)).status, 403, "Same-owner grants remain scoped to one merchant");
await json<AppearanceSnapshot>(await request(`/api/merchants/${sibling.merchant.id}/cart-appearance`, { expectedRevision: siblingAppearance.revision, appearance: { ...siblingAppearance.appearance, accent: "#445566" } }, owner), 200, "Edit second store independently");
assert.deepEqual(await getAppearance(owner, merchantId), appearance, "Same-owner stores have independent appearance state");
const siblingToken = /data-sepet-token="([0-9a-f]{64})"/.exec(sibling.embedCode)?.[1];
assert.ok(siblingToken);
assert.equal((await publicResponse(`${sibling.merchant.id}:${siblingToken}`, { etag: liveEtag })).status, 200, "Other stores never reuse a live validator");
appearance = await json<AppearanceSnapshot>(await request(`${store}/cart-appearance`, { expectedRevision: appearance.revision, appearance: { ...appearance.appearance, launcherLabel: "🛍️".repeat(20), radius: 0 } }, owner), 200, "Unicode length counts codepoints");
assert.deepEqual((await publicView(installation)).live, originalLive);
const beforePublish = await publicResponse(installation);
const beforePublishEtag = beforePublish.headers.get("ETag");
assert.ok(beforePublishEtag);
assert.equal((await publicResponse(installation, { etag: beforePublishEtag })).status, 304, "Draft-only product changes never invalidate live content");
await json<EditorPublishResponse>(await request(`${store}/editor/publish`, { token: grant.token, pathname: "/", expectedDraftRevision: pending.revision }, owner), 200, "Publish pending product independently");
assert.equal((await publicResponse(installation, { etag: beforePublishEtag })).status, 200, "Publication revision invalidates live metadata");
const afterPublish = await publicView(installation);
assert.deepEqual(afterPublish.live.document.products, [pendingProduct]);
assert.deepEqual(afterPublish.cartAppearance, appearance);
const cartIds = [publishedProduct.id, crypto.randomUUID()];
const cartResponse = await publicResponse(installation, { cartProducts: cartIds });
const cartEtag = cartResponse.headers.get("ETag");
assert.ok(cartEtag);
assert.equal((await publicResponse(installation, { cartProducts: [...cartIds].reverse(), etag: cartEtag })).status, 304, "Requested cart IDs use canonical sorted identity");
assert.equal((await publicResponse(installation, { cartProducts: [publishedProduct.id], etag: cartEtag })).status, 200, "Different cart scope never reuses a validator");
assert.equal((await publicResponse(installation, { pathname: "/another", cartProducts: cartIds, etag: cartEtag })).status, 200);
const finalSetup = await json<Setup>(await fetch(`${origin}${store}`, { headers: { Cookie: owner.cookie } }), 200, "Read current catalog CAS before site move");
const moved = await json<Setup>(await request(store, { expectedDraftRevision: finalSetup.draftSummary.draftRevision, name: "Moved store", websiteUrl: "http://localhost:8797/", currency: "USD" }, owner, origin, "PATCH"), 200, "Move website with catalog CAS");
assert.deepEqual(await getAppearance(owner, merchantId), appearance);
assert.equal((await request(`${store}/editor/appearance-save`, { token: grant.token, pathname: "/", expectedRevision: appearance.revision, appearance: customized }, owner)).status, 409, "A previous-site grant cannot save appearance after a site move");
assert.deepEqual(await getAppearance(owner, merchantId), appearance, "Rejected previous-site grants preserve appearance");
assert.equal((await publicResponse(installation, { etag: cartEtag })).status, 404, "Old origin and installation cannot use conditional metadata");
const movedToken = /data-sepet-token="([0-9a-f]{64})"/.exec(moved.embedCode)?.[1];
assert.ok(movedToken);
assert.equal((await publicView(`${merchantId}:${movedToken}`, { requestOrigin: "http://localhost:8797" })).mode, "hidden", "Styling never bypasses new-origin verification");
await json(await request("/api/auth/sign-out", {}, owner), 200, "Revoke real local session");
assert.equal((await request(`${store}/cart-appearance`, { expectedRevision: appearance.revision, appearance: customized }, owner)).status, 401);
assert.equal((await request(`${store}/editor/appearance-save`, { token: grant.token, pathname: "/", expectedRevision: appearance.revision, appearance: customized }, owner)).status, 401, "Logout revokes editor appearance writes");
console.log("PASS: real signed sessions, multistore appearance isolation, bounded validation and CAS, mapping-only publication, independent draft/live cosmetics, scoped conditional GET, canonical cart IDs, uncached preview, origin invalidation and logout revocation");
