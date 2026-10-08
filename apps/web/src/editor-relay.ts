import {
  parseStoreDocument,
  type Draft,
  type EditorPublishResponse,
  type EditorReadResponse,
  type EditorSessionResponse,
  type LivePublication,
  type StoreDocument,
  type Binding,
} from "@sepetkit/contracts/editor-document";
import type { MerchantView } from "@sepetkit/contracts/merchant";
import { parseAppearanceSnapshot, parseCartAppearance, type CartAppearance } from "@sepetkit/contracts/cart-appearance";
import { localDevelopment } from "./development";

export type RelayState =
  | { kind: "idle" | "connecting" | "connected" }
  | { kind: "error"; reason: string }
  | { kind: "publishing"; revision: number }
  | { kind: "publication-requested"; revision: number; document: StoreDocument };

export type EditorRelay = {
  open(input: { merchant: MerchantView }): void;
  stop(): void;
  confirmPublication(): void;
  cancelPublication(): void;
};

type Envelope = {
  merchantId: string;
  documentNonce: string;
};
type Hello = Envelope & { action: "hello"; channelId?: string; pathname: string };
type Command = Envelope & { channelId: string; requestId: string; pathname: string } & (
  | { action: "read" | "check" | "exit" }
  | { action: "save"; expectedDraftRevision: number; bindings: readonly Binding[] }
  | { action: "appearance-save"; expectedRevision: number; appearance: CartAppearance }
  | { action: "publish"; expectedDraftRevision: number }
  | { action: "products"; q: string; cursor: string | null; limit: number }
);
type Publication = {
  request: Extract<Command, { action: "publish" }>;
  generation: number;
} & (
  | { kind: "reading" }
  | { kind: "awaiting"; draft: Draft }
  | { kind: "publishing"; draft: Draft }
);
type Connection = {
  child: Window;
  merchant: MerchantView;
  siteOrigin: string;
  pathname: string;
  channelId: string;
  controller: AbortController;
  pageController: AbortController;
  token: string | null;
  expiresAt: number;
  clockOffsetMs: number;
  deadline: number;
  leaseUntil: number;
  connectUntil: number;
  nextCheck: number;
  checking: boolean;
  registered: boolean;
  handshaking: boolean;
  nonce: string | null;
  generation: number;
  seenNonces: Set<string>;
  requestIds: Set<string>;
  pendingIds: Set<string>;
  mutationQueue: Promise<void>;
  publication: Publication | null;
  timer: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MESSAGE_LIMIT = 144 * 1024;
const RESPONSE_LIMIT = 288 * 1024;
const LEASE_MS = 30_000;
const CHECK_MS = 15_000;

function object(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("invalid_input");
  return input as Record<string, unknown>;
}

function keys(input: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) {
  if (required.some((key) => !Object.hasOwn(input, key)) ||
    Object.keys(input).some((key) => !required.includes(key) && !optional.includes(key))) throw new Error("invalid_input");
}

function uuid(input: unknown): string {
  if (typeof input !== "string" || !UUID.test(input)) throw new Error("invalid_input");
  return input;
}

function integer(input: unknown, minimum = 1): number {
  if (typeof input !== "number" || !Number.isSafeInteger(input) || input < minimum) throw new Error("invalid_input");
  return input;
}

function boundedJson(input: unknown, limit: number): void {
  const encoded = JSON.stringify(input);
  if (typeof encoded !== "string" || encoded.length > limit || new TextEncoder().encode(encoded).length > limit) {
    throw new Error("invalid_input");
  }
}

function parseMessage(input: unknown): Hello | Command {
  boundedJson(input, MESSAGE_LIMIT);
  const value = object(input);
  if (value.type !== "sepet-editor" || value.version !== 1 ||
    typeof value.merchantId !== "string" || value.merchantId.length < 1 || value.merchantId.length > 128) {
    throw new Error("invalid_input");
  }
  if (typeof value.pathname !== "string" || !value.pathname.startsWith("/") || /[?#\s]/.test(value.pathname) || value.pathname.length > 2048) throw new Error("invalid_input");
  const envelope = { merchantId: value.merchantId, documentNonce: uuid(value.documentNonce), pathname: value.pathname };
  const common = ["type", "version", "merchantId", "documentNonce", "action", "pathname"];
  if (value.action === "hello") {
    keys(value, common, ["channelId"]);
    return Object.hasOwn(value, "channelId")
      ? { ...envelope, action: "hello", channelId: uuid(value.channelId) }
      : { ...envelope, action: "hello" };
  }
  const command = { ...envelope, channelId: uuid(value.channelId), requestId: uuid(value.requestId) };
  const commandKeys = [...common, "channelId", "requestId"];
  if (value.action === "save") {
    keys(value, [...commandKeys, "expectedDraftRevision", "bindings"]);
    if (!Array.isArray(value.bindings) || value.bindings.length > 500) throw new Error("invalid_input");
    const bindings: Binding[] = value.bindings.map(item => {
      const b = object(item), t = object(b.target);
      keys(b, ["kind", "id", "productId", "target"]); keys(t, ["pathname", "selector"]);
      if (b.kind !== "existing" || t.pathname !== command.pathname || typeof t.selector !== "string" || !t.selector.trim() || t.selector.length > 512) throw new Error("invalid_input");
      return { kind: "existing", id: uuid(b.id), productId: uuid(b.productId), target: { pathname: command.pathname, selector: t.selector } };
    });
    return { ...command, action: "save", expectedDraftRevision: integer(value.expectedDraftRevision), bindings };
  }
  if (value.action === "appearance-save") {
    keys(value, [...commandKeys, "expectedRevision", "appearance"]);
    return { ...command, action: "appearance-save", expectedRevision: integer(value.expectedRevision), appearance: parseCartAppearance(value.appearance) };
  }
  if (value.action === "publish") {
    keys(value, [...commandKeys, "expectedDraftRevision"]);
    return { ...command, action: "publish", expectedDraftRevision: integer(value.expectedDraftRevision) };
  }
  if (value.action === "products") {
    keys(value, [...commandKeys, "q"], ["cursor", "limit"]);
    if (typeof value.q !== "string" || value.q.length > 120 || (value.cursor !== undefined && value.cursor !== null && typeof value.cursor !== "string")) throw new Error("invalid_input");
    const limit = value.limit === undefined ? 25 : integer(value.limit);
    if (limit > 100) throw new Error("invalid_input");
    return { ...command, action: "products", q: value.q, cursor: typeof value.cursor === "string" ? value.cursor : null, limit };
  }
  if (value.action === "read" || value.action === "check" || value.action === "exit") {
    keys(value, commandKeys);
    return { ...command, action: value.action };
  }
  throw new Error("invalid_input");
}

function parseDraft(input: unknown, siteRevision: number): Draft {
  const value = object(input);
  keys(value, ["siteRevision", "revision", "document"]);
  if (integer(value.siteRevision) !== siteRevision) throw new Error("stale_site");
  return { siteRevision, revision: integer(value.revision), document: parseStoreDocument(value.document) };
}

function parseLive(input: unknown, siteRevision: number): LivePublication {
  const value = object(input);
  keys(value, ["siteRevision", "revision", "publishedAt", "document"]);
  if (integer(value.siteRevision) !== siteRevision) throw new Error("stale_site");
  const publishedAt = value.publishedAt === null ? null : integer(value.publishedAt);
  if (publishedAt !== null && publishedAt > 8640000000000000) throw new Error("invalid_response");
  return { siteRevision, revision: integer(value.revision, 0), publishedAt, document: parseStoreDocument(value.document) };
}

function parseRead(input: unknown, connection: Connection): EditorReadResponse {
  const value = object(input);
  keys(value, ["draft", "live", "cartAppearance", "expiresAt"]);
  const draft = parseDraft(value.draft, connection.merchant.siteRevision);
  const live = parseLive(value.live, connection.merchant.siteRevision);
  if (live.revision > draft.revision) throw new Error("invalid_response");
  const cartAppearance = parseAppearanceSnapshot(value.cartAppearance);
  if (cartAppearance.merchantId !== connection.merchant.id) throw new Error("invalid_response");
  return { draft, live, cartAppearance, expiresAt: parseLocalExpiry(value.expiresAt, connection) };
}

function parsePublish(input: unknown, connection: Connection): EditorPublishResponse {
  const value = object(input);
  keys(value, ["draft", "live", "cartAppearance", "expiresAt", "outcome"]);
  if (value.outcome !== "published" && value.outcome !== "already-published") throw new Error("invalid_response");
  const data = parseRead({ draft: value.draft, live: value.live, cartAppearance: value.cartAppearance, expiresAt: value.expiresAt }, connection);
  return { ...data, outcome: value.outcome };
}

function parseExpiry(input: unknown, maximum: number, now = Date.now()): number {
  const expiresAt = integer(input);
  if (expiresAt <= now) throw new Error("expired");
  if (expiresAt > maximum) throw new Error("invalid_response");
  return expiresAt;
}

function parseLocalExpiry(input: unknown, connection: Connection): number {
  return parseExpiry(integer(input) - connection.clockOffsetMs, connection.expiresAt);
}

function parseSession(input: unknown, connection: Connection): EditorSessionResponse {
  const value = object(input);
  keys(value, ["token", "merchantId", "siteOrigin", "websiteUrl", "issuedAt", "expiresAt"]);
  if (typeof value.token !== "string" || !value.token.startsWith("se1.") || value.token.length > 4096 ||
    typeof value.websiteUrl !== "string" || value.merchantId !== connection.merchant.id ||
    value.siteOrigin !== connection.siteOrigin || new URL(value.websiteUrl).href !== new URL(connection.merchant.websiteUrl).href) {
    throw new Error("invalid_response");
  }
  const issuedAt = integer(value.issuedAt);
  return {
    token: value.token,
    merchantId: connection.merchant.id,
    siteOrigin: connection.siteOrigin,
    websiteUrl: value.websiteUrl,
    issuedAt,
    expiresAt: parseExpiry(value.expiresAt, issuedAt + 15 * 60_000, issuedAt),
  };
}

class RequestFailure extends Error {
  constructor(readonly reason: string, readonly status: number) {
    super(reason);
  }
}

async function request(path: string, body: unknown, signal: AbortSignal, method = "POST"): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) controller.abort();
  const timeout = window.setTimeout(abort, 10_000);
  try {
    const response = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: method === "GET" ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    if (text.length > RESPONSE_LIMIT || new TextEncoder().encode(text).length > RESPONSE_LIMIT) throw new Error("invalid_response");
    const data: unknown = JSON.parse(text);
    if (response.ok) return data;
    const error = object(data);
    keys(error, ["error"], ["draft", "revision", "draftSummary"]);
    if (typeof error.error !== "string" || !/^[a-z_]{1,64}$/.test(error.error)) throw new Error("invalid_response");
    if (Object.hasOwn(error, "draft")) {
      const draft = object(error.draft);
      parseDraft(draft, integer(draft.siteRevision));
    }
    throw new RequestFailure(error.error, response.status);
  } finally {
    window.clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

function failureReason(error: unknown): string {
  if (error instanceof RequestFailure) return error.reason;
  if (error instanceof Error && ["expired", "stale_site", "invalid_input", "invalid_response"].includes(error.message)) return error.message;
  return "connection_lost";
}

export function createEditorRelay({ onState, onPublished, onDraft }: {
  onState: (state: RelayState) => void;
  onPublished?: (revision: number) => void;
  onDraft?: (draft: Draft, merchant: MerchantView) => void;
}): EditorRelay {
  let active: Connection | null = null;

  function send(connection: Connection, nonce: string, message: object): boolean {
    try {
      connection.child.postMessage({
        type: "sepet-editor", version: 1, merchantId: connection.merchant.id,
        channelId: connection.channelId, documentNonce: nonce, ...message,
      }, connection.siteOrigin);
      return true;
    } catch {
      return false;
    }
  }

  function finish(connection: Connection, reason?: string) {
    if (active !== connection) return;
    if (connection.nonce) send(connection, connection.nonce, { action: "stop", error: reason ?? "editor_stopped" });
    active = null;
    connection.controller.abort();
    connection.pageController.abort();
    connection.token = null;
    connection.publication = null;
    connection.pendingIds.clear();
    window.clearInterval(connection.timer);
    window.removeEventListener("message", receive);
    window.removeEventListener("pagehide", stop);
    window.removeEventListener("focus", resume);
    document.removeEventListener("visibilitychange", resume);
    onState(reason ? { kind: "error", reason } : { kind: "idle" });
  }

  function alive(connection: Connection, generation?: number): boolean {
    if (active !== connection || connection.controller.signal.aborted ||
      (generation !== undefined && connection.generation !== generation)) return false;
    if (connection.token && (Date.now() >= connection.expiresAt || performance.now() >= connection.deadline)) {
      finish(connection, "expired");
      return false;
    }
    if (connection.token && performance.now() >= connection.leaseUntil) {
      finish(connection, "connection_timeout");
      return false;
    }
    return true;
  }

  function authorize(connection: Connection, expiresAt: number) {
    connection.expiresAt = Math.min(connection.expiresAt, expiresAt);
    connection.deadline = Math.min(connection.deadline, performance.now() + Math.max(0, expiresAt - Date.now()));
    connection.leaseUntil = performance.now() + LEASE_MS;
  }

  function result(connection: Connection, command: Command, generation: number, data: unknown, error?: string) {
    if (!alive(connection, generation) || connection.nonce !== command.documentNonce) return;
    connection.pendingIds.delete(command.requestId);
    if (!send(connection, command.documentNonce, {
      action: "result", requestId: command.requestId, ok: !error,
      ...(error ? { error } : { data }),
    })) finish(connection, "opener_unavailable");
  }

  function failRequest(connection: Connection, command: Command, generation: number, error: unknown) {
    if (!alive(connection, generation)) return;
    const reason = failureReason(error);
    if ((error instanceof RequestFailure && (error.status === 401 || error.status === 403)) ||
      reason === "expired" || reason === "stale_site" || reason === "invalid_response") {
      finish(connection, reason);
      return;
    }
    result(connection, command, generation, undefined, reason);
  }

  async function check(connection: Connection, generation: number) {
    if (!alive(connection, generation) || !connection.token || connection.checking) return;
    connection.checking = true;
    try {
      const value = object(await request(`/api/merchants/${connection.merchant.id}/editor/check`, { token: connection.token, pathname: connection.pathname }, connection.pageController.signal));
      if (!alive(connection, generation)) return;
      keys(value, ["expiresAt"]);
      authorize(connection, parseLocalExpiry(value.expiresAt, connection));
    } catch (error) {
      if (!alive(connection, generation)) return;
      if (error instanceof RequestFailure && (error.status === 401 || error.status === 403) ||
        ["expired", "stale_site", "invalid_response", "invalid_input"].includes(failureReason(error))) {
        finish(connection, failureReason(error));
      }
    } finally {
      if (active === connection && generation === connection.generation) connection.checking = false;
    }
  }

  function resume() {
    const connection = active;
    if (!connection || document.visibilityState === "hidden" || !alive(connection)) return;
    void check(connection, connection.generation);
  }

  function tick(connection: Connection) {
    if (!alive(connection)) return;
    try {
      if (connection.child.closed) {
        finish(connection, "popup_closed");
        return;
      }
    } catch {
      finish(connection, "opener_unavailable");
      return;
    }
    if ((!connection.registered || connection.handshaking) && performance.now() >= connection.connectUntil) {
      finish(connection, "connection_timeout");
      return;
    }
    if (connection.token && performance.now() >= connection.nextCheck) {
      connection.nextCheck = performance.now() + CHECK_MS;
      void check(connection, connection.generation);
    }
  }

  async function hello(connection: Connection, message: Hello) {
    if (!connection.token || !alive(connection) ||
      (message.channelId !== undefined && message.channelId !== connection.channelId) ||
      (!connection.registered && message.channelId !== connection.channelId)) return;
    if (connection.nonce === message.documentNonce && connection.handshaking) return;
    if (connection.nonce !== message.documentNonce) {
      if (connection.seenNonces.has(message.documentNonce)) return;
      if (connection.seenNonces.size >= 128) {
        finish(connection, "request_limit");
        return;
      }
      connection.pageController.abort();
      connection.pageController = new AbortController();
      connection.generation += 1;
      connection.nonce = message.documentNonce;
      connection.seenNonces.add(message.documentNonce);
      connection.requestIds.clear();
      connection.pendingIds.clear();
      connection.publication = null;
      connection.checking = false;
      connection.connectUntil = performance.now() + LEASE_MS;
      onState({ kind: "connecting" });
    }
    const generation = connection.generation;
    connection.handshaking = true;
    connection.pathname = message.pathname;
    try {
      const raw = await request(`/api/merchants/${connection.merchant.id}/editor/read`, { token: connection.token, pathname: connection.pathname }, connection.pageController.signal);
      if (!alive(connection, generation)) return;
      const data = parseRead(raw, connection);
      authorize(connection, data.expiresAt);
      if (!send(connection, message.documentNonce, { action: "welcome", requestId: message.documentNonce, data })) {
        finish(connection, "opener_unavailable");
        return;
      }
      connection.registered = true;
      connection.handshaking = false;
      onState(connection.publication?.kind === "awaiting"
        ? { kind: "publication-requested", revision: connection.publication.draft.revision, document: connection.publication.draft.document }
        : { kind: "connected" });
      onDraft?.(data.draft, connection.merchant);
    } catch (error) {
      if (alive(connection, generation)) finish(connection, failureReason(error));
    }
  }

  async function execute(connection: Connection, command: Command, generation: number) {
    if (!alive(connection, generation) || !connection.token || connection.nonce !== command.documentNonce) return;
    if ((command.action === "save" || command.action === "appearance-save" || command.action === "publish") && connection.publication) {
      result(connection, command, generation, undefined, "publication_pending");
      return;
    }
    try {
      connection.pathname = command.pathname;
      if (command.action === "products") {
        const query = new URLSearchParams({ channel: "draft", q: command.q, limit: String(command.limit) });
        if (command.cursor) query.set("cursor", command.cursor);
        const page = object(await request(`/api/merchants/${connection.merchant.id}/products?${query}`, undefined, connection.pageController.signal, "GET"));
        keys(page, ["items", "nextCursor", "revision", "siteRevision"]);
        if (!Array.isArray(page.items) || (page.nextCursor !== null && typeof page.nextCursor !== "string") || integer(page.siteRevision) !== connection.merchant.siteRevision) throw new Error("invalid_response");
        integer(page.revision);
        result(connection, command, generation, page);
        return;
      }
      if (command.action === "publish") {
        const publication: Publication = { kind: "reading", request: command, generation };
        connection.publication = publication;
        const raw = await request(`/api/merchants/${connection.merchant.id}/editor/read`, { token: connection.token, pathname: connection.pathname }, connection.pageController.signal);
        if (!alive(connection, generation) || connection.publication !== publication) return;
        const data = parseRead(raw, connection);
        authorize(connection, data.expiresAt);
        if (data.draft.revision !== command.expectedDraftRevision) {
          connection.publication = null;
          result(connection, command, generation, undefined, "stale_draft");
          return;
        }
        connection.publication = { ...publication, kind: "awaiting", draft: data.draft };
        onState({ kind: "publication-requested", revision: data.draft.revision, document: data.draft.document });
        return;
      }
      if (command.action === "exit") {
        result(connection, command, generation, { expiresAt: connection.expiresAt });
        finish(connection);
        return;
      }
      const body = command.action === "save"
        ? { token: connection.token, expectedDraftRevision: command.expectedDraftRevision, bindings: command.bindings, pathname: command.pathname }
        : command.action === "appearance-save"
          ? { token: connection.token, expectedRevision: command.expectedRevision, appearance: command.appearance, pathname: command.pathname }
          : { token: connection.token, pathname: command.pathname };
      const raw = await request(`/api/merchants/${connection.merchant.id}/editor/${command.action}`, body, connection.pageController.signal);
      if (!alive(connection, generation)) return;
      let data: EditorReadResponse | { expiresAt: number };
      if (command.action === "check") {
        const value = object(raw);
        keys(value, ["expiresAt"]);
        data = { expiresAt: parseLocalExpiry(value.expiresAt, connection) };
      } else {
        data = parseRead(raw, connection);
      }
      authorize(connection, data.expiresAt);
      result(connection, command, generation, data);
      if ("draft" in data && alive(connection, generation)) onDraft?.(data.draft, connection.merchant);
    } catch (error) {
      if (connection.publication?.request.requestId === command.requestId && generation === connection.generation) connection.publication = null;
      failRequest(connection, command, generation, error);
    }
  }

  function receive(event: MessageEvent<unknown>) {
    const connection = active;
    if (!connection || event.source !== connection.child || event.origin !== connection.siteOrigin || !alive(connection)) return;
    let message: Hello | Command;
    try {
      message = parseMessage(event.data);
    } catch {
      return;
    }
    if (message.merchantId !== connection.merchant.id) return;
    if (message.action === "hello") {
      void hello(connection, message);
      return;
    }
    if (!connection.registered || connection.handshaking || message.channelId !== connection.channelId ||
      message.documentNonce !== connection.nonce) return;
    const generation = connection.generation;
    if (connection.requestIds.has(message.requestId)) return;
    if (connection.requestIds.size >= 2048 || connection.pendingIds.size >= 32) {
      finish(connection, "request_limit");
      return;
    }
    connection.requestIds.add(message.requestId);
    connection.pendingIds.add(message.requestId);
    if (message.action === "save" || message.action === "appearance-save" || message.action === "publish") {
      if (connection.publication) {
        result(connection, message, generation, undefined, "publication_pending");
        return;
      }
      connection.mutationQueue = connection.mutationQueue.then(() => execute(connection, message, generation));
    } else {
      void execute(connection, message, generation);
    }
  }

  async function launch(connection: Connection) {
    try {
      const started = performance.now();
      const raw = await request(`/api/merchants/${connection.merchant.id}/editor-session`, {
        siteRevision: connection.merchant.siteRevision, channelId: connection.channelId,
      }, connection.controller.signal);
      if (!alive(connection)) return;
      const session = parseSession(raw, connection);
      connection.token = session.token;
      // Use the server grant duration, subtracting request time, in the browser's clock.
      connection.clockOffsetMs = session.issuedAt - (Date.now() - Math.ceil(performance.now() - started));
      connection.expiresAt = session.expiresAt - connection.clockOffsetMs;
      connection.deadline = performance.now() + Math.max(0, connection.expiresAt - Date.now());
      connection.leaseUntil = performance.now() + LEASE_MS;
      const url = new URL(session.websiteUrl);
      const fragment = new URLSearchParams({ commerce_editor: connection.channelId });
      if (url.hash) fragment.set("commerce_editor_hash", url.hash.slice(1));
      url.hash = fragment.toString();
      connection.child.location.replace(url.href);
    } catch (error) {
      if (!alive(connection)) return;
      try { connection.child.close(); } catch { }
      finish(connection, failureReason(error));
    }
  }

  function open({ merchant }: { merchant: MerchantView }): void {
    stop();
    if (window.top !== window) {
      onState({ kind: "error", reason: "framed_dashboard" });
      return;
    }
    let child: Window | null = null;
    try {
      const website = new URL(merchant.websiteUrl);
      if ((website.protocol !== "https:" && website.protocol !== "http:") || website.username || website.password) {
        throw new Error("invalid_input");
      }
      child = window.open("about:blank", "_blank");
      if (!child) {
        onState({ kind: "error", reason: "popup_blocked" });
        return;
      }
      child.document.title = "SepetKit editörü açılıyor";
      const referrer = child.document.createElement("meta");
      referrer.name = "referrer";
      referrer.content = "no-referrer";
      child.document.head.append(referrer);
      const notice = child.document.createElement("p");
      notice.textContent = "SepetKit editörü hazırlanıyor. Bu pencereyi ve mağaza panelini açık tutun.";
      child.document.body.append(notice);
      const connection: Connection = {
        child, merchant, siteOrigin: website.origin, pathname: website.pathname, channelId: crypto.randomUUID(),
        controller: new AbortController(), pageController: new AbortController(),
        token: null, expiresAt: 0, clockOffsetMs: 0, deadline: Infinity, leaseUntil: Infinity,
        connectUntil: performance.now() + LEASE_MS, nextCheck: performance.now() + CHECK_MS,
        checking: false, registered: false, handshaking: false, nonce: null, generation: 0,
        seenNonces: new Set(), requestIds: new Set(), pendingIds: new Set(),
        mutationQueue: Promise.resolve(), publication: null, timer: 0,
      };
      active = connection;
      window.addEventListener("message", receive);
      window.addEventListener("pagehide", stop);
      window.addEventListener("focus", resume);
      document.addEventListener("visibilitychange", resume);
      connection.timer = window.setInterval(() => tick(connection), 1000);
      onState({ kind: "connecting" });
      void launch(connection);
    } catch {
      try { child?.close(); } catch { }
      onState({ kind: "error", reason: "popup_unavailable" });
    }
  }

  function stop(): void {
    if (active) finish(active);
  }

  function confirmPublication(): void {
    const connection = active;
    const publication = connection?.publication;
    if (!connection || publication?.kind !== "awaiting" || window.top !== window ||
      (!navigator.userActivation.isActive && !localDevelopment()) || !alive(connection, publication.generation)) return;
    const approved: Publication = { ...publication, kind: "publishing" };
    connection.publication = approved;
    onState({ kind: "publishing", revision: approved.draft.revision });
    connection.mutationQueue = connection.mutationQueue.then(async () => {
      if (!alive(connection, approved.generation) || connection.publication !== approved || !connection.token) return;
      try {
        const raw = await request(`/api/merchants/${connection.merchant.id}/editor/publish`, {
          token: connection.token, expectedDraftRevision: approved.draft.revision, pathname: connection.pathname,
        }, connection.pageController.signal);
        if (!alive(connection, approved.generation) || connection.publication !== approved) return;
        const data = parsePublish(raw, connection);
        if (data.live.revision !== approved.draft.revision) throw new Error("invalid_response");
        authorize(connection, data.expiresAt);
        connection.publication = null;
        result(connection, approved.request, approved.generation, data);
        onState({ kind: "connected" });
        if (alive(connection, approved.generation)) onDraft?.(data.draft, connection.merchant);
        onPublished?.(data.live.revision);
      } catch (error) {
        if (connection.publication === approved) connection.publication = null;
        failRequest(connection, approved.request, approved.generation, error);
        if (active === connection) onState({ kind: "connected" });
      }
    });
  }

  function cancelPublication(): void {
    const connection = active;
    const publication = connection?.publication;
    if (!connection || publication?.kind !== "awaiting" || !alive(connection, publication.generation)) return;
    connection.publication = null;
    result(connection, publication.request, publication.generation, undefined, "publication_cancelled");
    onState({ kind: "connected" });
  }

  return { open, stop, confirmPublication, cancelPublication };
}
