import { makeSignature } from "better-auth/crypto";
import { fileURLToPath } from "node:url";

export interface LocalAuthFixture {
  userId: string;
  sessionId: string;
  username: string;
  cookie: string;
}

export async function createLocalAuthFixture(options: { origin?: string; userId?: string } = {}): Promise<LocalAuthFixture> {
  const origin = options.origin ?? "http://127.0.0.1:8787";
  const url = new URL(origin);
  if (options.userId !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(options.userId)) throw new Error("Existing fixture userId must be a UUID");
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("Fixtures require isolated local Worker");
  const variables = await Bun.file(new URL("../.dev.vars", import.meta.url)).text();
  const match = /^BETTER_AUTH_SECRET\s*=\s*(.*?)\s*$/m.exec(variables);
  const secret = match?.[1]?.replace(/^(["'])(.*)\1$/, "$2");
  if (!secret || secret.length < 32) throw new Error("Ignored .dev.vars requires local BETTER_AUTH_SECRET");
  const userId = options.userId ?? crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const username = `fixture_${userId.slice(0, 8)}`;
  const token = crypto.randomUUID() + crypto.randomUUID();
  const now = Date.now();
  const newUserSql = options.userId === undefined
    ? `INSERT INTO user(id,name,email,email_verified,username,created_at,updated_at) VALUES('${userId}','Local Fixture','${username}@example.com',1,'${username}',${now},${now});`
    : "";
  const sql = `${newUserSql} INSERT INTO session(id,token,user_id,expires_at,created_at,updated_at) VALUES('${sessionId}','${token}','${userId}',${now + 3_600_000},${now},${now});`;
  const child = Bun.spawn([process.execPath, "x", "wrangler", "d1", "execute", "sepet-local-auth", "--local", "--config", "wrangler.dev.jsonc", "--command", sql], { cwd: fileURLToPath(new URL("..", import.meta.url)), stdout: "pipe", stderr: "pipe" });
  await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (await child.exited !== 0) throw new Error("Local fixture insertion failed");
  const signature = await makeSignature(token, secret);
  return { userId, sessionId, username, cookie: `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}` };
}
