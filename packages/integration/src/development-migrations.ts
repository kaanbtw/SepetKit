import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { unstable_splitSqlQuery } from "wrangler";
import { initializeDevelopmentBootstrap, type DevelopmentDatabase } from "@sepetkit/api/tooling/development-bootstrap";

export async function applyDevelopmentMigrations(db: DevelopmentDatabase, directory: string): Promise<void> {
  await db.exec("CREATE TABLE IF NOT EXISTS development_migration (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL)");
  for (const name of (await readdir(directory)).filter(name => /^\d+.*\.sql$/.test(name)).sort()) {
    const sql = await readFile(join(directory, name), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const previous = await db.prepare("SELECT checksum FROM development_migration WHERE name=?").bind(name).first<{ checksum: string }>();
    if (previous) {
      if (previous.checksum !== checksum) throw new Error(`Applied local migration changed: ${name}`);
      continue;
    }
    const statements = unstable_splitSqlQuery(sql.replace(/--> statement-breakpoint/g, ""));
    await db.batch([
      ...statements.map(statement => db.prepare(statement)),
      db.prepare("INSERT INTO development_migration(name,checksum,applied_at) VALUES(?,?,?)").bind(name, checksum, Date.now()),
    ]);
  }
  await initializeDevelopmentBootstrap(db);
}
