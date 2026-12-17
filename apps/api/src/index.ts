import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/client.js";
import { migrate } from "./db/migrate.js";

export async function start(): Promise<void> {
  const config = loadConfig();
  const { sqlite } = openDatabase(config.dbPath);
  migrate(sqlite);
  const https = config.nodeEnv === "production" && config.tlsKeyPath && config.tlsCertPath
    ? { key: readFileSync(config.tlsKeyPath), cert: readFileSync(config.tlsCertPath) }
    : undefined;
  const app = await buildApp({
    sqlite,
    config,
    fetchImpl: fetch,
    https,
  });
  await app.listen({
    host: config.nodeEnv === "production" ? "0.0.0.0" : "127.0.0.1",
    port: config.port,
  });
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  start().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : "startup failed";
    console.error(message === "INVALID_CONFIG" || message === "MIGRATIONS_MISSING" ? message : "startup failed");
    process.exit(1);
  });
}
