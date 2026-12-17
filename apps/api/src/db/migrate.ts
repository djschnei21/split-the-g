import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type Database from "better-sqlite3";

export function migrationsDir(): string {
  return join(import.meta.dirname, "../../drizzle");
}

export function migrate(sqlite: Database.Database, dir = migrationsDir()): void {
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
  } catch {
    throw new Error("MIGRATIONS_MISSING");
  }
  if (names.length === 0) throw new Error("MIGRATIONS_MISSING");
  sqlite.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  )`);
  const applied = new Set(
    (sqlite.prepare("SELECT id FROM schema_migrations").all() as Array<{ id: string }>).map((row) => row.id),
  );
  const insert = sqlite.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)");
  for (const name of names) {
    if (applied.has(name)) continue;
    const sql = readFileSync(join(dir, name), "utf8");
    const apply = sqlite.transaction(() => {
      sqlite.exec(sql);
      insert.run(name, Date.now());
    });
    apply.immediate();
  }
}
