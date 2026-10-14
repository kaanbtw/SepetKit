import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { createHmac, randomBytes } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { repositoryPaths } from "./repository-paths.ts";

const WORKER = "sepet-dev";
const DATABASE = "sepet-dev-db";
const CONFIG = "wrangler.hosted-dev.jsonc";
const DEFAULT_ACCOUNT = "bb9a023338c336f22ea9e49e4f669c81";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const root = repositoryPaths.repositoryRoot;
const configPath = join(root, CONFIG);
const wrangler = join(root, "node_modules/wrangler/bin/wrangler.js");

class DeploymentFailure extends Error {}
class ApiFailure extends DeploymentFailure {
  constructor(readonly status: number, readonly codes: number[], operation: string, readonly subdomainTaken = false) {
    super(`${operation} failed with Cloudflare HTTP ${status}${codes.length ? `, error codes ${codes.join(", ")}` : ""}. Check token permissions for the selected account. No provider response or credentials are printed.`);
  }
}

type DeploymentState = {
  version: 1;
  accountId: string;
  worker: typeof WORKER;
  database: typeof DATABASE;
  databaseId: string | null;
  origin: string | null;
  authSecret: string;
  encryptionKey: string;
};
type DatabaseIdentity = { id: string; name: string };
type ApiResponse = { result: unknown; pagination: unknown };
type CloudflareApi = {
  accountPath: string;
  api: (path: string, method?: string, body?: unknown) => Promise<ApiResponse>;
  list: (path: string) => Promise<unknown[]>;
  subdomain: () => Promise<string | null>;
};

function object(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new DeploymentFailure(`${label} has an unexpected response shape.`);
  return Object.fromEntries(Object.entries(value));
}
function string(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length > 2048) throw new DeploymentFailure(`${label} must be a bounded string.`);
  return value;
}
function parseJson(value: string, label: string): unknown {
  try { return JSON.parse(value); } catch { throw new DeploymentFailure(`${label} is not valid JSON.`); }
}
function canonicalOrigin(subdomain: string): string {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain)) throw new DeploymentFailure("Cloudflare returned an invalid workers.dev subdomain.");
  return `https://${WORKER}.${subdomain}.workers.dev`;
}
function databaseIdentity(value: unknown): DatabaseIdentity {
  const record = object(value, "D1 database");
  const id = string(record.uuid, "D1 UUID");
  if (!UUID.test(id)) throw new DeploymentFailure("Cloudflare returned an invalid D1 UUID.");
  return { id, name: string(record.name, "D1 name") };
}

async function boundedJson(response: Response, label: string): Promise<unknown> {
  if (!response.body) throw new DeploymentFailure(`${label} returned an empty body.`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 1_048_576) throw new DeploymentFailure(`${label} exceeded the 1 MiB response limit.`);
      chunks.push(part.value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  return parseJson(Buffer.concat(chunks).toString("utf8"), label);
}

function cloudflare(token: string, accountId: string): CloudflareApi {
  const accountPath = `/accounts/${accountId}`;
  async function api(path: string, method = "GET", body?: unknown): Promise<ApiResponse> {
    let response: Response;
    try {
      response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
        method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(30_000), redirect: "error",
      });
    } catch { throw new DeploymentFailure(`Cloudflare ${method} request failed or timed out. Check connectivity and token access; credentials are not printed.`); }
    const payload = object(await boundedJson(response, "Cloudflare API"), "Cloudflare API");
    if (!response.ok || payload.success !== true) {
      const codes: number[] = [];
      let subdomainTaken = false;
      if (Array.isArray(payload.errors)) {
        for (const error of payload.errors.slice(0, 10)) {
          const record = object(error, "Cloudflare error");
          if (typeof record.code === "number" && Number.isSafeInteger(record.code)) codes.push(record.code);
          if (typeof record.message === "string" && record.message.length <= 2048 &&
            /subdomain.{0,100}(?:already|taken|unavailable|exists)|(?:already|taken|unavailable).{0,100}subdomain/i.test(record.message)) subdomainTaken = true;
        }
      }
      throw new ApiFailure(response.status, codes, `Cloudflare ${method} ${path.split("?")[0]}`, subdomainTaken);
    }
    return { result: payload.result, pagination: payload.result_info };
  }
  async function list(path: string): Promise<unknown[]> {
    const values: unknown[] = [];
    for (let page = 1; page <= 50; page++) {
      const response = await api(`${accountPath}${path}?per_page=100&page=${page}`);
      if (!Array.isArray(response.result) || response.result.length > 1000) throw new DeploymentFailure("Cloudflare returned an invalid resource list.");
      values.push(...response.result);
      if (response.pagination !== undefined && response.pagination !== null) {
        const metadata = object(response.pagination, "Cloudflare pagination");
        if (typeof metadata.total_pages === "number" && Number.isSafeInteger(metadata.total_pages) && metadata.total_pages >= 0) {
          if (page >= metadata.total_pages) return values;
          continue;
        }
      }
      if (response.result.length < 100) return values;
    }
    throw new DeploymentFailure("Cloudflare resource listing exceeded 50 pages; refusing incomplete identity checks.");
  }
  async function subdomain(): Promise<string | null> {
    try {
      const result = object((await api(`${accountPath}/workers/subdomain`)).result, "workers.dev registration");
      if (result.subdomain === null || result.subdomain === "") return null;
      const registered = string(result.subdomain, "workers.dev subdomain");
      canonicalOrigin(registered);
      return registered;
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 404) return null;
      throw error;
    }
  }
  return { api, list, subdomain, accountPath };
}

async function readState(path: string, accountId: string): Promise<DeploymentState | null> {
  let file;
  try { file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") return null;
    throw new DeploymentFailure("Cannot safely open hosted deployment state. Refusing to rotate remote secrets.");
  }
  try {
    const metadata = await file.stat();
    if (!metadata.isFile() || metadata.size > 16_384 || (metadata.mode & 0o077) !== 0 || (process.getuid && metadata.uid !== process.getuid())) {
      throw new DeploymentFailure("Hosted deployment state must be an owned regular file with mode 0600. Refusing unsafe secret storage.");
    }
    const state = object(parseJson(await file.readFile("utf8"), "Hosted deployment state"), "Hosted deployment state");
    if (state.version !== 1 || state.accountId !== accountId || state.worker !== WORKER || state.database !== DATABASE ||
      !(state.databaseId === null || (typeof state.databaseId === "string" && UUID.test(state.databaseId))) ||
      !(state.origin === null || (typeof state.origin === "string" && /^https:\/\/sepet-dev\.[a-z0-9-]+\.workers\.dev$/.test(state.origin))) ||
      typeof state.authSecret !== "string" || !/^[0-9a-f]{64}$/.test(state.authSecret) ||
      typeof state.encryptionKey !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(state.encryptionKey) || Buffer.from(state.encryptionKey, "base64").length !== 32) {
      throw new DeploymentFailure("Hosted deployment state has a mismatched identity or invalid keys. Restore its original backup; do not regenerate keys for an existing Worker.");
    }
    return { version: 1, accountId, worker: WORKER, database: DATABASE, databaseId: state.databaseId, origin: state.origin, authSecret: state.authSecret, encryptionKey: state.encryptionKey };
  } finally { await file.close(); }
}

async function saveState(path: string, state: DeploymentState): Promise<void> {
  const temporary = `${path}.${randomBytes(8).toString("hex")}.tmp`;
  const file = await open(temporary, "wx", 0o600);
  try { await file.writeFile(`${JSON.stringify(state)}\n`); await file.sync(); }
  finally { await file.close(); }
  await rename(temporary, path);
}

async function command(label: string, executable: string, args: string[], environment: NodeJS.ProcessEnv, input?: string): Promise<void> {
  process.stderr.write(`${label}\n`);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, { cwd: root, env: environment, shell: false, stdio: ["pipe", "ignore", "ignore"] });
    const timer = setTimeout(() => { child.kill("SIGKILL"); }, 15 * 60_000);
    child.on("error", () => {
      clearTimeout(timer);
      reject(new DeploymentFailure(`${label} could not start. Ensure Bun and Node 22 are on PATH and repository dependencies are installed.`));
    });
    child.stdin.on("error", () => undefined);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new DeploymentFailure(`${label} failed (${signal ? `signal ${signal}` : `exit ${code}`}). Child output is suppressed to prevent credential disclosure. Nothing was rolled back; rerun after fixing this stage.`));
    });
    child.stdin.end(input === undefined ? undefined : `${input}\n`);
  });
}

function validateConfig(value: unknown) {
  const config = object(value, "Hosted Wrangler config");
  const dev = object(object(config.env, "Hosted Wrangler environments").dev, "Hosted dev environment");
  const assets = object(dev.assets, "Hosted dev assets");
  const vars = object(dev.vars, "Hosted dev vars");
  if (!Array.isArray(dev.d1_databases) || dev.d1_databases.length !== 1) throw new DeploymentFailure("Hosted config must bind only its own D1 database.");
  const database = object(dev.d1_databases[0], "Hosted D1 binding");
  if (config.name !== WORKER || dev.name !== WORKER || config.main !== "./apps/api/src/development-worker.ts" ||
    (dev.main !== undefined && dev.main !== config.main) || dev.workers_dev !== true ||
    assets.directory !== "./dist-dev" || assets.binding !== "ASSETS" || database.binding !== "DB" ||
    database.database_name !== DATABASE || database.migrations_dir !== "drizzle" ||
    vars.APP_ENV !== "staging" || vars.HOSTED_DEMO !== "1" || vars.ALLOW_LIVE_PAYMENTS !== "0" ||
    vars.RESEND_API_KEY !== "local_dummy_hosted_demo" || vars.RESEND_FROM_EMAIL !== "demo@sepetkit.example" ||
    vars.PAYMENT_CREDENTIALS_KEY_VERSION !== "hosted-demo-1" ||
    config.routes !== undefined || dev.routes !== undefined || dev.route !== undefined || config.route !== undefined ||
    config.services !== undefined || dev.services !== undefined || vars.BETTER_AUTH_SECRET !== undefined || vars.PAYMENT_CREDENTIALS_ENCRYPTION_KEY !== undefined) {
    throw new DeploymentFailure("Hosted config identity or isolation settings changed. Refusing to touch a production Worker, routes, services, or provider credentials.");
  }
  dev.vars = vars;
  dev.d1_databases = [database];
  config.env = { ...object(config.env, "Hosted Wrangler environments"), dev };
  return { config, dev, vars, database };
}

async function checkWorkerIdentity(api: CloudflareApi, state: DeploymentState, origin: string): Promise<void> {
  const settings = object((await api.api(`${api.accountPath}/workers/scripts/${WORKER}/settings`)).result, "Worker settings");
  if (!Array.isArray(settings.bindings)) throw new DeploymentFailure("Existing Worker has no validated bindings. Refusing adoption.");
  const bindings = settings.bindings.map(binding => object(binding, "Worker binding"));
  const binding = (name: string) => bindings.find(item => item.name === name);
  const db = binding("DB");
  if (binding("HOSTED_DEMO")?.text !== "1" || binding("APP_ENV")?.text !== "staging" ||
    binding("ALLOW_LIVE_PAYMENTS")?.text !== "0" || binding("AUTH_ORIGIN")?.text !== origin ||
    db?.type !== "d1" || db.id !== state.databaseId || bindings.filter(item => item.type === "d1").length !== 1) {
    throw new DeploymentFailure("Existing sepet-dev Worker does not match the saved hosted-demo identity, origin, or D1 UUID. Refusing to overwrite it.");
  }
}

async function smoke(origin: string, authSecret: string): Promise<void> {
  const token = createHmac("sha256", authSecret).update(`sepet-hosted-demo-bootstrap-v1:${origin}`).digest("hex");
  const headers: Record<string, string> = { Origin: origin, Referer: `${origin}/login`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json" };
  let cookie = "";
  async function request(path: string, method = "GET", body?: unknown, extra: Record<string, string> = {}, timeoutMs = 60_000): Promise<Response> {
    try {
      return await fetch(new URL(path, origin), { method, headers: { ...headers, ...extra, ...(cookie ? { Cookie: cookie } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
    } catch { throw new DeploymentFailure(`Hosted ${method} ${path} failed or timed out. Saved database and secrets are retained; rerun after checking Worker availability.`); }
  }
  async function json(path: string, method = "GET", body?: unknown, extra: Record<string, string> = {}): Promise<Record<string, unknown>> {
    const response = await request(path, method, body, extra);
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new DeploymentFailure(`Hosted ${method} ${path} returned HTTP ${response.status}${response.status === 409 ? "; another bootstrap holds the lease, rerun after it finishes" : ""}. No response body or secrets are printed.`);
    }
    return object(await boundedJson(response, `Hosted ${path}`), `Hosted ${path}`);
  }
  const readinessDeadline = Date.now() + 60_000;
  let readinessStatus = 0;
  do {
    const remaining = readinessDeadline - Date.now();
    if (remaining <= 0) break;
    const ready = await request("/api/dev/runtime", "GET", undefined, {}, remaining);
    readinessStatus = ready.status;
    await ready.body?.cancel();
    if (readinessStatus === 200) break;
    if (![404, 503].includes(readinessStatus)) throw new DeploymentFailure(`Hosted runtime readiness returned HTTP ${readinessStatus}.`);
    await delay(Math.min(1000, Math.max(0, readinessDeadline - Date.now())));
  } while (Date.now() < readinessDeadline);
  if (readinessStatus !== 200) throw new DeploymentFailure(`Hosted runtime did not become ready within 60 seconds, last HTTP ${readinessStatus}. Saved database and secrets are retained.`);
  const seeded = await json("/api/dev/bootstrap", "POST", {}, { Authorization: `Bearer ${token}` });
  if (typeof seeded.merchantId !== "string" || !UUID.test(seeded.merchantId)) throw new DeploymentFailure("Bootstrap did not return a valid merchant ID.");
  const runtime = await json("/api/dev/runtime");
  if (Object.keys(runtime).sort().join(",") !== "appOrigin,autoConfirm,capability,demoEmail,inboxUrl,kind,storeUrl,version" ||
    runtime.kind !== "local-demo" || runtime.version !== 1 || runtime.appOrigin !== origin || runtime.demoEmail !== "melike@sepetkit.com" ||
    runtime.storeUrl !== "/dev/store" || runtime.inboxUrl !== "/dev/inbox" || runtime.autoConfirm !== true ||
    typeof runtime.capability !== "string" || !/^[0-9a-f]{64}$/.test(runtime.capability) || runtime.capability === token) {
    throw new DeploymentFailure("Hosted runtime metadata does not match the canonical demo contract.");
  }
  await json("/api/account/otp/request", "POST", { email: runtime.demoEmail });
  const capabilityHeaders = { "X-Development-Capability": runtime.capability };
  let codeResponse = await request("/api/dev/demo-code", "POST", {}, capabilityHeaders);
  if (codeResponse.status === 404) {
    await codeResponse.body?.cancel();
    process.stderr.write("Waiting once for the normal account OTP resend cooldown. No OTP is printed.\n");
    await delay(61_000);
    await json("/api/account/otp/request", "POST", { email: runtime.demoEmail });
    codeResponse = await request("/api/dev/demo-code", "POST", {}, capabilityHeaders);
  }
  if (codeResponse.status !== 200) {
    await codeResponse.body?.cancel();
    throw new DeploymentFailure(`Simulated OTP disclosure returned HTTP ${codeResponse.status} after the bounded cooldown wait.`);
  }
  const delivered = object(await boundedJson(codeResponse, "Simulated OTP delivery"), "Simulated OTP delivery");
  if (typeof delivered.otp !== "string" || !/^\d{6}$/.test(delivered.otp)) throw new DeploymentFailure("Simulated OTP delivery did not return a valid challenge.");
  const verified = await request("/api/account/otp/verify", "POST", { email: runtime.demoEmail, otp: delivered.otp });
  if (verified.status !== 200) { await verified.body?.cancel(); throw new DeploymentFailure(`Normal OTP verification failed with HTTP ${verified.status}. No OTP is printed.`); }
  cookie = verified.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  await verified.body?.cancel();
  if (!cookie.includes("better-auth.session_token=")) throw new DeploymentFailure("Normal OTP verification did not issue a session cookie.");
  const account = await json("/api/account");
  if (object(account.user, "Hosted account user").email !== runtime.demoEmail) throw new DeploymentFailure("Normal account session belongs to an unexpected identity.");
  const stores = await json("/api/merchants");
  if (!Array.isArray(stores.merchants) || !stores.merchants.some(value => object(value, "Hosted merchant").id === seeded.merchantId)) throw new DeploymentFailure("Seeded merchant is not visible through the normal account session.");
  const signedOut = await request("/api/auth/sign-out", "POST", {});
  await signedOut.body?.cancel();
  if (signedOut.status !== 200) throw new DeploymentFailure(`Smoke session sign-out returned HTTP ${signedOut.status}.`);
}

async function main(): Promise<void> {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token || token.length > 4096 || /\s/.test(token)) throw new DeploymentFailure("CLOUDFLARE_API_TOKEN is missing or malformed. Export an API token with Account Read, Workers Scripts Edit, Workers Subdomain Edit, and D1 Edit permissions. No files, secrets, or remote resources were written.");
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? DEFAULT_ACCOUNT;
  if (!/^[0-9a-f]{32}$/.test(accountId)) throw new DeploymentFailure("CLOUDFLARE_ACCOUNT_ID must be the exact 32-character account ID. No writes occurred.");
  const api = cloudflare(token, accountId);
  let verifiedToken: ApiResponse;
  try { verifiedToken = await api.api("/user/tokens/verify"); }
  catch (error) {
    if (!(error instanceof ApiFailure) || ![401, 403, 404].includes(error.status)) throw error;
    verifiedToken = await api.api(`${api.accountPath}/tokens/verify`);
  }
  if (object(verifiedToken.result, "Token verification").status !== "active") throw new DeploymentFailure("Cloudflare API token is not active. No writes occurred.");
  if (object((await api.api(api.accountPath)).result, "Cloudflare account").id !== accountId) throw new DeploymentFailure("Cloudflare account identity mismatch. No writes occurred.");

  const stateDirectory = join(root, ".wrangler/hosted-dev", accountId);
  const statePath = join(stateDirectory, "deployment-state.json");
  let state = await readState(statePath, accountId);
  const config = validateConfig(parseJson(await readFile(configPath, "utf8"), "Hosted Wrangler config"));
  const [databaseValues, workersResponse, initialSubdomain] = await Promise.all([api.list("/d1/database"), api.api(`${api.accountPath}/workers/scripts`), api.subdomain()]);
  if (!Array.isArray(workersResponse.result)) throw new DeploymentFailure("Cloudflare returned an invalid Worker script list.");
  const workers = workersResponse.result;
  const databases = databaseValues.map(databaseIdentity).filter(database => database.name === DATABASE);
  const workerExists = workers.some(value => object(value, "Worker identity").id === WORKER);
  if (databases.length > 1) throw new DeploymentFailure("Multiple sepet-dev-db identities exist. Refusing ambiguous adoption.");
  const database = databases[0];
  if ((!state && (database || workerExists)) || (state?.databaseId === null && (database || workerExists))) throw new DeploymentFailure("Existing sepet-dev Worker or sepet-dev-db has no saved ownership and secret state. Refusing adoption or secret rotation, including when remote secrets already exist. Cloudflare cannot return secret values; deliberately restore/import the original .wrangler/hosted-dev/<account>/deployment-state.json backup.");
  if (state?.databaseId && (!database || database.id !== state.databaseId)) throw new DeploymentFailure("Saved D1 UUID no longer matches sepet-dev-db. Refusing to replace data or bind another database.");
  if (config.database.database_id !== undefined && config.database.database_id !== state?.databaseId) throw new DeploymentFailure("Hosted config D1 UUID is not the saved owned database. No writes occurred.");
  if (state?.origin && (!initialSubdomain || canonicalOrigin(initialSubdomain) !== state.origin)) throw new DeploymentFailure("Account workers.dev subdomain changed since this demo was provisioned. Refusing origin or secret identity changes.");
  if (workerExists) {
    if (!state || !initialSubdomain) throw new DeploymentFailure("Cannot establish ownership of the existing Worker.");
    await checkWorkerIdentity(api, state, canonicalOrigin(initialSubdomain));
  }

  await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
  if (!(await lstat(stateDirectory)).isDirectory()) throw new DeploymentFailure("Hosted state directory is not a real directory.");
  await chmod(stateDirectory, 0o700);
  const lockPath = join(stateDirectory, "deployment.lock");
  let lock;
  try { lock = await open(lockPath, "wx", 0o600); }
  catch { throw new DeploymentFailure("Another deploy owns the hosted deployment lock. If a process was terminated, remove only deployment.lock after confirming no deployment is running."); }
  try {
    const lockedState = await readState(statePath, accountId);
    if (JSON.stringify(lockedState) !== JSON.stringify(state)) throw new DeploymentFailure("Another deploy changed saved ownership or secrets during preflight. No remote mutation occurred; rerun with the new state.");
    const environment = { ...process.env, CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: accountId, CI: "true", WRANGLER_SEND_METRICS: "false", WRANGLER_LOG: "error" };
    await command("Building dedicated hosted assets with bun run build:dev", "bun", ["run", "build:dev"], environment);
    state ??= { version: 1, accountId, worker: WORKER, database: DATABASE, databaseId: null, origin: null, authSecret: randomBytes(32).toString("hex"), encryptionKey: randomBytes(32).toString("base64") };
    await saveState(statePath, state);
    let registeredSubdomain = initialSubdomain;
    if (!registeredSubdomain) {
      for (const candidate of ["kaanbtw", "kaanbtw-sepet", `kaanbtw-${accountId.slice(0, 8)}`]) {
        registeredSubdomain = await api.subdomain();
        if (registeredSubdomain) break;
        try { await api.api(`${api.accountPath}/workers/subdomain`, "PUT", { subdomain: candidate }); }
        catch (error) { if (!(error instanceof ApiFailure) || !(error.status === 409 || error.subdomainTaken)) throw error; }
        registeredSubdomain = await api.subdomain();
        if (registeredSubdomain) break;
      }
      if (!registeredSubdomain) throw new DeploymentFailure("Could not register kaanbtw or either close workers.dev variant. No existing subdomain was changed.");
    }
    state.origin = canonicalOrigin(registeredSubdomain);
    await saveState(statePath, state);
    if (!state.databaseId) {
      const created = databaseIdentity((await api.api(`${api.accountPath}/d1/database`, "POST", { name: DATABASE })).result);
      if (created.name !== DATABASE) throw new DeploymentFailure("D1 creation returned an unexpected identity. Refusing binding.");
      state.databaseId = created.id;
      await saveState(statePath, state);
    }
    config.config.account_id = accountId;
    config.dev.account_id = accountId;
    config.database.database_id = state.databaseId;
    config.vars.AUTH_ORIGIN = state.origin;
    const temporaryConfig = `${configPath}.${randomBytes(8).toString("hex")}.tmp`;
    const configFile = await open(temporaryConfig, "wx", 0o644);
    try { await configFile.writeFile(`${JSON.stringify(config.config, null, 2)}\n`); }
    finally { await configFile.close(); }
    await rename(temporaryConfig, configPath);
    const common = ["--config", CONFIG, "--env", "dev"];
    await command("Applying root migrations to owned remote sepet-dev-db", process.execPath, [wrangler, "d1", "migrations", "apply", DATABASE, "--remote", ...common], environment);
    await command("Deploying isolated sepet-dev Worker and dist-dev assets", process.execPath, [wrangler, "deploy", ...common], environment);
    await command("Uploading retained auth secret without output", process.execPath, [wrangler, "secret", "put", "BETTER_AUTH_SECRET", ...common], environment, state.authSecret);
    await command("Uploading retained encryption secret without output", process.execPath, [wrangler, "secret", "put", "PAYMENT_CREDENTIALS_ENCRYPTION_KEY", ...common], environment, state.encryptionKey);
    await smoke(state.origin, state.authSecret);
    process.stdout.write(`Hosted demo ready: ${state.origin}\nDatabase: ${DATABASE} (${state.databaseId})\nBootstrap and normal OTP/account smoke passed. Keep the private deployment state backed up; Cloudflare cannot return stored secret values.\n`);
  } finally { await lock.close(); await unlink(lockPath); }
}

main().catch(error => {
  process.stderr.write(`${error instanceof DeploymentFailure ? error.message : "Hosted deployment failed during local file or process handling. No credentials are printed; preserve deployment state and investigate the failed stage."}\n`);
  process.exitCode = 1;
});
