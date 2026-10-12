import assert from "node:assert/strict";
import type { AppearanceSnapshot } from "@sepetkit/contracts/cart-appearance";
import type { Binding, DraftSummary, EditorPublishResponse, EditorReadResponse, EditorSessionResponse, LivePublication } from "@sepetkit/contracts/editor-document";
import type { ProductCommandResponse, ProductPage } from "@sepetkit/contracts/catalog";
import type { MerchantView } from "@sepetkit/contracts/merchant";
import { createLocalAuthFixture } from "./auth-fixture";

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


const owner = await createLocalAuthFixture({ origin });
const authenticated = await json<{ user: { id: string } }>(await fetch(`${origin}/api/auth/get-session`, { headers: { Cookie: owner.cookie } }), 200, "Accept real signed persisted local session");
assert.equal(authenticated.user.id, owner.userId);
const setup = await json<Setup>(await request("/api/merchants", { name: "Preserved cart read check", websiteUrl: `${siteOrigin}/`, currency: "TRY" }, owner), 201, "Create a hidden merchant");
const merchantId = setup.merchant.id;
const store = `/api/merchants/${merchantId}`;
const installToken = /data-sepet-token="([0-9a-f]{64})"/.exec(setup.embedCode)?.[1];
assert.ok(installToken);
const installation = `${merchantId}:${installToken}`;
const grant = await json<EditorSessionResponse>(await request(`${store}/editor-session`, { siteRevision: setup.merchant.siteRevision, channelId: crypto.randomUUID() }, owner), 200, "Issue mapping editor session");
const appearance = (await readEditor(owner, store, grant.token)).cartAppearance;
const hidden = await publicResponse(installation);
const hiddenEtag = hidden.headers.get("ETag");
assert.ok(hiddenEtag);
assert.equal((await publicView(installation)).mode, "hidden", "Reading saved appearance does not activate a hidden store");
assert.deepEqual((await publicView(installation)).cartAppearance, appearance);
assert.equal((await publicResponse(installation, { etag: hiddenEtag })).status, 304, "Unchanged hidden cart metadata revalidates");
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
const pending = await json<ProductCommandResponse>(await request(`${store}/products/${publishedProduct.id}`, { expectedDraftRevision: productState.draft.revision, product: { name: "Unpublished replacement", priceMinor: 99999 } }, owner, origin, "PATCH"), 200, "Single-product draft write succeeds");
const pendingProduct = pending.item;
const visible = await publicView(installation);
assert.equal(visible.mode, "live");
assert.deepEqual(visible.live, originalLive, "Reading cart metadata never publishes pending prices or names");
assert.deepEqual(visible.cartAppearance, appearance);
const privateState = await readEditor(owner, store, grant.token);
assert.deepEqual(privateState.draft.document.products, [pendingProduct]);
assert.deepEqual(privateState.live, originalLive);
assert.deepEqual(privateState.cartAppearance, appearance);
const page = await json<ProductPage>(await fetch(`${origin}${store}/products?channel=draft&limit=1&q=Unpublished`, { headers: { Cookie: owner.cookie } }), 200, "Read actual paginated draft products");
assert.equal(page.items[0]?.id, pendingProduct.id);
assert.equal(page.nextCursor, null);
const outsider = await createLocalAuthFixture({ origin });
assert.ok([403, 404].includes((await request(`${store}/editor/read`, { token: grant.token, pathname: "/" }, outsider)).status), "Another tenant cannot read private editor state");
const sibling = await json<Setup>(await request("/api/merchants", { name: "Independent cart read store", websiteUrl: `${siteOrigin}/`, currency: "EUR" }, owner), 201, "Create second store for same owner");
const siblingToken = /data-sepet-token="([0-9a-f]{64})"/.exec(sibling.embedCode)?.[1];
assert.ok(siblingToken);
assert.equal((await publicResponse(`${sibling.merchant.id}:${siblingToken}`, { etag: liveEtag })).status, 200, "Other stores never reuse a live validator");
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
const movedGrant = await json<EditorSessionResponse>(await request(`${store}/editor-session`, { siteRevision: moved.merchant.siteRevision, channelId: crypto.randomUUID() }, owner), 200, "Issue a mapping grant for the moved site");
assert.deepEqual((await readEditor(owner, store, movedGrant.token)).cartAppearance, appearance, "Moving the site preserves stored cart appearance");
assert.equal((await request(`${store}/editor/read`, { token: grant.token, pathname: "/" }, owner)).status, 409, "Previous-site grants cannot read current editor state");
assert.equal((await publicResponse(installation, { etag: cartEtag })).status, 404, "Old origin and installation cannot use conditional metadata");
const movedToken = /data-sepet-token="([0-9a-f]{64})"/.exec(moved.embedCode)?.[1];
assert.ok(movedToken);
assert.equal((await publicView(`${merchantId}:${movedToken}`, { requestOrigin: "http://localhost:8797" })).mode, "hidden", "Styling never bypasses new-origin verification");
await json(await request("/api/auth/sign-out", {}, owner), 200, "Revoke real local session");
assert.equal((await request(`${store}/editor/read`, { token: movedGrant.token, pathname: "/" }, owner)).status, 401, "Logout revokes private editor reads");
console.log("PASS: preserved public/editor appearance reads, mapping publication, independent draft/live state, tenant isolation, scoped conditional GET, canonical cart IDs, uncached preview, origin invalidation and logout revocation");
