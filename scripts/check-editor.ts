import assert from "node:assert/strict";
import type { Draft, EditorPublishResponse, EditorReadResponse, EditorSessionResponse, LivePublication, StoreDocument } from "../src/editor-document";
import { signToken } from "../src/token";
import type { MerchantResponse, MerchantView } from "../src/merchant";
import type { DraftSummary } from "../src/editor-document";

const origin = "http://127.0.0.1:8787";
const siteOrigin = "http://localhost:8795";
type Account = Readonly<{ cookie: string; username: string; password: string }>;
type Merchant = Pick<MerchantView, "id" | "siteRevision" | "status" | "publishedAt">;
type Setup = Readonly<{ merchant: Merchant; embedCode: string; draftSummary: DraftSummary }>;

async function request(path: string, body: unknown, account?: Account, requestOrigin = origin): Promise<Response> {
  return fetch(`${origin}${path}`, {
    method: "POST",
    headers: {
      Origin: requestOrigin,
      "Content-Type": "application/json",
      ...(account ? { Cookie: account.cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function json<T>(response: Response, status: number, scenario: string): Promise<T> {
  assert.equal(response.status, status, scenario);
  return await response.json() as T;
}

async function register(): Promise<Account> {
  const username = `editor_${crypto.randomUUID().slice(0, 8)}`;
  const password = crypto.randomUUID();
  const response = await request("/api/register", { username, password });
  assert.equal(response.status, 200, "Create an isolated local editor account");
  return { username, password, cookie: response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ") };
}

async function setup(account: Account, name = "Editor API check", websiteUrl = `${siteOrigin}/`): Promise<Setup> {
  return json<Setup>(await request("/api/merchant", { name, websiteUrl, currency: "TRY" }, account), 200, "Save merchant setup");
}

async function ownerSnapshot(account: Account): Promise<MerchantResponse> {
  return json<MerchantResponse>(await fetch(`${origin}/api/merchant`, {
    headers: { Cookie: account.cookie },
  }), 200, "Read saved draft readiness as authenticated owner");
}

async function issue(account: Account, merchant: Merchant): Promise<EditorSessionResponse> {
  return json<EditorSessionResponse>(await request("/api/merchant/editor-session", {
    siteRevision: merchant.siteRevision,
    channelId: crypto.randomUUID(),
  }, account), 200, "Authenticated merchant can issue an editor session without publishing");
}

async function read(account: Account, token: string): Promise<EditorReadResponse> {
  return json<EditorReadResponse>(await request("/api/merchant/editor/read", { token }, account), 200, "Read owner-authorized draft and live snapshots");
}

async function save(account: Account, token: string, draft: Draft, document: StoreDocument): Promise<EditorReadResponse> {
  return json<EditorReadResponse>(await request("/api/merchant/editor/save", {
    token, expectedDraftRevision: draft.revision, document,
  }, account), 200, "Save exact expected draft revision");
}

async function publish(account: Account, token: string, revision: number): Promise<EditorPublishResponse> {
  return json<EditorPublishResponse>(await request("/api/merchant/editor/publish", {
    token, expectedDraftRevision: revision,
  }, account), 200, "Publish the reviewed saved draft revision");
}

function install(setup: Setup): string {
  const token = /data-sepet-token="([0-9a-f]{64})"/.exec(setup.embedCode)?.[1];
  assert.ok(token, "Setup exposes a public installation token");
  return `${setup.merchant.id}:${token}`;
}

async function publicView(installation: string, site = siteOrigin, preview?: string): Promise<{ mode: string; live?: LivePublication }> {
  const response = await fetch(`${origin}/api/embed/seen`, {
    method: "POST",
    headers: { Origin: site, "Content-Type": "text/plain" },
    body: `${installation}${preview ? `:${preview}` : ""}`,
  });
  const value = await json<{ mode: string; live?: LivePublication }>(response, 200, "Read ordinary public snapshot");
  assert.equal("draft" in value, false, "Public response never discloses private draft");
  assert.equal("draftSummary" in value, false, "Public response never discloses private draft readiness");
  assert.equal("token" in value, false, "Public response never discloses editor token");
  return value;
}

async function expectError(response: Response, status: number, error: string): Promise<void> {
  const value = await json<{ error: string }>(response, status, error);
  assert.equal(value.error, error);
}

async function signedVariant(token: string, changes: Readonly<Record<string, unknown>>): Promise<string> {
  const payload = token.split(".")[1];
  assert.ok(payload);
  const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  assert.ok(claims && typeof claims === "object" && !Array.isArray(claims));
  const vars = await Bun.file(".dev.vars").text();
  const secret = /^BETTER_AUTH_SECRET=(.+)$/m.exec(vars)?.[1]?.trim().replace(/^["']|["']$/g, "");
  assert.ok(secret, "Local signing secret is needed to exercise correctly signed lifetime variants");
  const encoded = Buffer.from(JSON.stringify({ ...claims, ...changes })).toString("base64url");
  return `se1.${encoded}.${await signToken(`sepet-editor-v1:${encoded}`, secret)}`;
}

const owner = await register();
assert.deepEqual(await ownerSnapshot(owner), { merchant: null, embedCode: null, draftSummary: null });
const initialSetup = await setup(owner);
const installation = install(initialSetup);
const session = await issue(owner, initialSetup.merchant);
assert.equal(session.siteOrigin, siteOrigin);
assert.ok(session.expiresAt > Date.now() && session.expiresAt <= Date.now() + 15 * 60 * 1000);
let state = await read(owner, session.token);
assert.equal(state.draft.document.products.length, 0);
assert.equal(state.live.revision, 0);
assert.equal((await publicView(installation)).mode, "hidden");
assert.equal((await request("/api/merchant/editor/read", { token: session.token })).status, 401, "Token alone is not owner authentication");
assert.equal((await request("/api/merchant/editor/read", { token: session.token }, owner, siteOrigin)).status, 403, "Merchant-origin request cannot use private editor endpoints");
assert.equal((await request("/api/merchant/editor/read", { token: `${session.token.slice(0, -1)}${session.token.endsWith("0") ? "1" : "0"}` }, owner)).status, 403, "Modified signed token is denied");
const outsider = await register();
assert.equal((await request("/api/merchant/editor/read", { token: session.token }, outsider)).status, 403, "Different authenticated owner cannot use the session");
const anotherLoginResponse = await request("/api/auth/sign-in/username", { username: owner.username, password: owner.password });
assert.equal(anotherLoginResponse.status, 200, "Owner logs in with a distinct valid session");
const anotherLogin: Account = {
  ...owner,
  cookie: anotherLoginResponse.headers.getSetCookie().map((value) => value.split(";")[0]).join("; "),
};
assert.equal((await request("/api/merchant/editor/read", { token: session.token }, anotherLogin)).status, 403,
  "The same owner in a different valid login cannot use the original editor token");
assert.equal((await request("/api/auth/sign-out", {}, anotherLogin)).status, 200);
const now = Date.now();
for (const changes of [
  { issuedAt: now - 10000, expiresAt: now - 1000 },
  { issuedAt: now + 60000, expiresAt: now + 120000 },
  { issuedAt: now, expiresAt: now + 900001 },
  { sessionId: crypto.randomUUID() },
]) {
  const token = await signedVariant(session.token, changes);
  for (const action of ["read", "check", "save", "publish"]) {
    assert.equal((await request(`/api/merchant/editor/${action}`, { token }, owner)).status, 403,
      `Correctly signed expired/future/overlong/other-login token cannot ${action}`);
  }
}

const productId = crypto.randomUUID();
const existingId = crypto.randomUUID();
const firstDocument: StoreDocument = {
  ...state.draft.document,
  products: [{ id: productId, name: "Seramik kupa", priceMinor: 12500 }],
  bindings: [{ kind: "existing", id: existingId, productId, target: { pathname: "/", selector: "#buy-button" } }],
};
for (const invalid of [
  { ...firstDocument, products: [{ id: productId, name: "Seramik kupa", priceMinor: 0 }] },
  { ...firstDocument, products: [] },
  { ...firstDocument, bindings: [...firstDocument.bindings, firstDocument.bindings[0]] },
  { ...firstDocument, executable: "alert(1)" },
]) {
  assert.equal((await request("/api/merchant/editor/save", {
    token: session.token, expectedDraftRevision: state.draft.revision, document: invalid,
  }, owner)).status, 400, "Invalid prices/references/duplicate IDs/unknown fields are rejected");
}
state = await save(owner, session.token, state.draft, { ...firstDocument, bindings: [] });
assert.deepEqual((await ownerSnapshot(owner)).draftSummary, {
  draftRevision: state.draft.revision, productCount: 1, bindingCount: 0, hasSavedMapping: false,
}, "A saved product without a button mapping is not reported as a saved mapping");
state = await save(owner, session.token, state.draft, firstDocument);
const firstRevision = state.draft.revision;
const mappedSnapshot = await ownerSnapshot(owner);
assert.deepEqual(mappedSnapshot.draftSummary, {
  draftRevision: firstRevision, productCount: 1, bindingCount: 1, hasSavedMapping: true,
}, "Owner readiness reflects the validated saved mapping");
assert.equal(mappedSnapshot.merchant?.status, "draft", "Saving mapping does not publish installation");
assert.equal(mappedSnapshot.merchant?.publishedAt, null, "Saving mapping does not create a publication timestamp");
assert.equal((await publicView(installation)).mode, "hidden", "Saving does not activate installation");
await expectError(await request("/api/merchant/editor/publish", { token: session.token, expectedDraftRevision: firstRevision }, owner), 409, "installation_not_verified");
const verified = await json<{ verified: boolean; draftSummary: DraftSummary }>(await request("/api/merchant/verify", {}, owner), 200, "Verify an actual embed-seen signal");
assert.equal(verified.verified, true);
assert.deepEqual(verified.draftSummary, mappedSnapshot.draftSummary, "Verification returns current saved mapping readiness");
const installed = await json<MerchantResponse>(await request("/api/merchant/publish", { siteRevision: initialSetup.merchant.siteRevision }, owner), 200, "Existing install publication remains supported");
assert.deepEqual(installed.draftSummary, mappedSnapshot.draftSummary, "Installation publication retains coherent draft readiness");
let live = await publicView(installation);
assert.equal(live.mode, "live");
assert.equal(live.live?.document.products.length, 0, "Install publication does not promote saved editor draft");
const firstPublication = await publish(owner, session.token, firstRevision);
assert.equal(firstPublication.outcome, "published");
live = await publicView(installation);
assert.equal(live.live?.document.products[0]?.priceMinor, 12500);
assert.equal(live.live?.document.bindings[0]?.kind, "existing");

const insertedId = crypto.randomUUID();
const secondDocument: StoreDocument = {
  ...state.draft.document,
  products: [{ id: productId, name: "Seramik kupa <3", priceMinor: 15000 }],
  bindings: [...state.draft.document.bindings, {
    kind: "inserted", id: insertedId, productId,
    anchor: { pathname: "/", selector: "#add-point", placement: "append" }, label: "Yeni sepete ekle",
  }],
};
state = await save(owner, session.token, state.draft, secondDocument);
const secondRevision = state.draft.revision;
const noOp = await save(owner, session.token, state.draft, secondDocument);
assert.equal(noOp.draft.revision, secondRevision, "Identical save does not bump revision");
live = await publicView(installation);
assert.equal(live.live?.document.products[0]?.priceMinor, 12500, "Draft price never leaks to ordinary visitors");
assert.equal(live.live?.document.bindings.length, 1, "Inserted draft button is not published by save");
await expectError(await request("/api/merchant/editor/save", { token: session.token, expectedDraftRevision: firstRevision, document: secondDocument }, owner), 409, "stale_draft");
const repeat = await publish(owner, session.token, firstRevision);
assert.equal(repeat.outcome, "already-published");
assert.equal(repeat.live.publishedAt, firstPublication.live.publishedAt, "Retry preserves publication timestamp");
assert.equal(repeat.live.document.products[0]?.priceMinor, 12500, "Retry cannot accidentally publish newer draft");
const preview = await json<{ previewUrl: string }>(await request("/api/merchant/preview", { siteRevision: initialSetup.merchant.siteRevision }, owner), 200, "Create existing shareable installation preview");
const previewToken = new URL(preview.previewUrl).searchParams.get("commerce_preview");
assert.ok(previewToken);
const previewView = await publicView(installation, siteOrigin, previewToken);
assert.equal(previewView.mode, "preview");
assert.equal(previewView.live?.document.products[0]?.priceMinor, 12500, "Shareable preview never exposes private draft");

await setup(owner, "Renamed draft shop");
state = await read(owner, session.token);
assert.equal(state.draft.document.storeName, "Renamed draft shop");
assert.equal(state.live.document.storeName, "Editor API check", "Setup metadata changes only draft");
await expectError(await request("/api/merchant/editor/publish", { token: session.token, expectedDraftRevision: secondRevision }, owner), 409, "stale_draft");
const latestPublication = await publish(owner, session.token, state.draft.revision);
assert.equal(latestPublication.live.document.products[0]?.priceMinor, 15000);
assert.equal(latestPublication.live.document.bindings.length, 2);
await expectError(await request("/api/merchant/editor/publish", { token: session.token, expectedDraftRevision: firstRevision }, owner), 409, "stale_draft");
assert.equal((await publicView(installation)).live?.document.products[0]?.priceMinor, 15000, "Stale publication never rolls back live");

const raceBase = state.draft;
const competing = await Promise.all(["First writer", "Second writer"].map((name) => request("/api/merchant/editor/save", {
  token: session.token, expectedDraftRevision: raceBase.revision,
  document: { ...raceBase.document, products: [{ id: productId, name, priceMinor: 17000 }] },
}, owner)));
assert.deepEqual(competing.map((response) => response.status).sort(), [200, 409], "Exactly one concurrent save wins");
state = await read(owner, session.token);
assert.equal(state.draft.revision, raceBase.revision + 1);
assert.equal(state.live.document.products[0]?.priceMinor, 15000, "Concurrent draft save leaves live unchanged");

const away = await setup(owner, "Renamed draft shop", "http://localhost:8796/");
assert.equal(away.merchant.siteRevision, initialSetup.merchant.siteRevision + 1);
await expectError(await request("/api/merchant/editor/read", { token: session.token }, owner), 409, "stale_site");
const returned = await setup(owner, "Renamed draft shop");
assert.equal(returned.merchant.siteRevision, initialSetup.merchant.siteRevision + 2);
await expectError(await request("/api/merchant/editor/read", { token: session.token }, owner), 409, "stale_site");
const fresh = await issue(owner, returned.merchant);
state = await read(owner, fresh.token);
assert.equal(state.draft.document.products[0]?.id, productId, "Origin changes preserve private catalog IDs");
assert.equal(state.draft.document.bindings.length, 0, "Origin changes invalidate DOM bindings");
assert.deepEqual(returned.draftSummary, {
  draftRevision: state.draft.revision, productCount: 1, bindingCount: 0, hasSavedMapping: false,
}, "Origin reset retains products but requires a new saved mapping");
state = await save(owner, fresh.token, state.draft, {
  ...state.draft.document,
  bindings: [{ kind: "existing", id: existingId, productId, target: { pathname: "/", selector: "#buy-button" } }],
});
assert.equal((await ownerSnapshot(owner)).draftSummary?.hasSavedMapping, true);
state = await save(owner, fresh.token, state.draft, { ...state.draft.document, bindings: [] });
const deletedSnapshot = await ownerSnapshot(owner);
assert.deepEqual(deletedSnapshot.draftSummary, {
  draftRevision: state.draft.revision, productCount: 1, bindingCount: 0, hasSavedMapping: false,
}, "Deleting the final saved mapping regresses current readiness");
assert.equal(deletedSnapshot.merchant?.status, "draft", "Readiness changes do not publish installation");
assert.equal(state.live.document.products.length, 0, "A-B-A does not revive old live config");
assert.equal((await publicView(install(returned))).mode, "hidden", "Origin changes require installation verification/publication again");

const signOut = await request("/api/auth/sign-out", {}, owner);
assert.equal(signOut.status, 200, "Delete the owner login session");
for (const path of ["read", "check", "save", "publish"]) {
  assert.equal((await request(`/api/merchant/editor/${path}`, {
    token: fresh.token, expectedDraftRevision: state.draft.revision, document: state.draft.document,
  }, owner)).status, 401, `Logged-out owner cannot ${path} even with valid editor token`);
}
console.log("PASS: owner-bound editor, strict document invariants, isolated draft/live and shareable preview, CAS races, idempotent atomic publication, stale rollback denial, origin A-B-A invalidation, logout revocation");
