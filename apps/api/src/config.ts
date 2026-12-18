import { existsSync } from "node:fs";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(0).max(65535).default(8080),
  PUBLIC_ORIGIN: z.string().min(1).default("http://localhost:5173"),
  DB_PATH: z.string().min(1).default("./var/rooms.sqlite"),
  CV_SERVICE_URL: z.string().min(1).default("http://127.0.0.1:8001"),
  CV_BACKEND: z.enum(["heuristic", "onnx"]).default("heuristic"),
  CV_ALLOW_HEURISTIC_STAGING: z.string().optional(),
  TLS_CERT_PATH: z.string().min(1).optional(),
  TLS_KEY_PATH: z.string().min(1).optional(),
  WEB_DIST: z.string().min(1).optional(),
}).strict();

/** Temporary friends-only staging. Only "1" or "true" (any case) opts in. */
export function explicitOptIn(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const value = raw.trim().toLowerCase();
  return value === "1" || value === "true";
}

export type AppConfig = {
  nodeEnv: "development" | "test" | "production";
  port: number;
  publicOrigin: string;
  dbPath: string;
  cvServiceUrl: string;
  cvBackend: "heuristic" | "onnx";
  allowHeuristicStaging: boolean;
  tlsCertPath?: string;
  tlsKeyPath?: string;
  webDist?: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse({
    NODE_ENV: env.NODE_ENV,
    PORT: env.PORT,
    PUBLIC_ORIGIN: env.PUBLIC_ORIGIN,
    DB_PATH: env.DB_PATH,
    CV_SERVICE_URL: env.CV_SERVICE_URL,
    CV_BACKEND: env.CV_BACKEND,
    CV_ALLOW_HEURISTIC_STAGING: env.CV_ALLOW_HEURISTIC_STAGING,
    TLS_CERT_PATH: env.TLS_CERT_PATH,
    TLS_KEY_PATH: env.TLS_KEY_PATH,
    WEB_DIST: env.WEB_DIST,
  });
  if (!parsed.success) throw new Error("INVALID_CONFIG");
  try {
    const cvUrl = new URL(parsed.data.CV_SERVICE_URL);
    if (cvUrl.protocol !== "http:" && cvUrl.protocol !== "https:") throw new Error("bad");
  } catch {
    throw new Error("INVALID_CONFIG");
  }
  const cfg = parsed.data;
  const allowHeuristicStaging = explicitOptIn(cfg.CV_ALLOW_HEURISTIC_STAGING);
  if (cfg.NODE_ENV === "production") {
    if (!cfg.PUBLIC_ORIGIN.startsWith("https://")) throw new Error("INVALID_CONFIG");
    if (cfg.CV_BACKEND !== "onnx" && !(cfg.CV_BACKEND === "heuristic" && allowHeuristicStaging)) {
      throw new Error("INVALID_CONFIG");
    }
    if (!cfg.TLS_CERT_PATH || !cfg.TLS_KEY_PATH) throw new Error("INVALID_CONFIG");
    if (!existsSync(cfg.TLS_CERT_PATH) || !existsSync(cfg.TLS_KEY_PATH)) throw new Error("INVALID_CONFIG");
  }
  return {
    nodeEnv: cfg.NODE_ENV,
    port: cfg.PORT,
    publicOrigin: cfg.PUBLIC_ORIGIN.replace(/\/$/, ""),
    dbPath: cfg.DB_PATH,
    cvServiceUrl: cfg.CV_SERVICE_URL.replace(/\/$/, ""),
    cvBackend: cfg.CV_BACKEND,
    allowHeuristicStaging,
    tlsCertPath: cfg.TLS_CERT_PATH,
    tlsKeyPath: cfg.TLS_KEY_PATH,
    webDist: cfg.WEB_DIST,
  };
}

export function originAllowed(origin: string | undefined, config: AppConfig): boolean {
  if (!origin) return false;
  if (origin === config.publicOrigin) return true;
  if (config.nodeEnv === "production") return false;
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

export function socketOrigin(config: AppConfig): string {
  const url = new URL(config.publicOrigin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.origin;
}
