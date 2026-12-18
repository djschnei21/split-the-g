import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as pathJoin } from "node:path";
import { describe, expect, it } from "vitest";
import { explicitOptIn, loadConfig } from "../config.js";

function productionEnv(dir: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const cert = pathJoin(dir, "cert.pem");
  const key = pathJoin(dir, "key.pem");
  writeFileSync(cert, "cert");
  writeFileSync(key, "key");
  return {
    NODE_ENV: "production",
    PUBLIC_ORIGIN: "https://example.com",
    TLS_CERT_PATH: cert,
    TLS_KEY_PATH: key,
    CV_BACKEND: "heuristic",
    ...extra,
  };
}

describe("production CV backend gate", () => {
  it("treats only 1 or true as an explicit staging opt-in", () => {
    expect(explicitOptIn(undefined)).toBe(false);
    expect(explicitOptIn("")).toBe(false);
    expect(explicitOptIn("0")).toBe(false);
    expect(explicitOptIn("false")).toBe(false);
    expect(explicitOptIn("yes")).toBe(false);
    expect(explicitOptIn("1")).toBe(true);
    expect(explicitOptIn(" TRUE ")).toBe(true);
  });

  it("refuses production heuristic unless the staging flag is set", () => {
    const dir = mkdtempSync(pathJoin(tmpdir(), "stg-config-"));
    try {
      const base = productionEnv(dir);
      expect(() => loadConfig(base)).toThrow(/INVALID_CONFIG/);
      expect(() => loadConfig({ ...base, CV_ALLOW_HEURISTIC_STAGING: "0" })).toThrow(/INVALID_CONFIG/);
      expect(() => loadConfig({ ...base, CV_ALLOW_HEURISTIC_STAGING: "yes" })).toThrow(/INVALID_CONFIG/);
      const staged = loadConfig({ ...base, CV_ALLOW_HEURISTIC_STAGING: "1" });
      expect(staged.cvBackend).toBe("heuristic");
      expect(staged.allowHeuristicStaging).toBe(true);
      expect(() =>
        loadConfig({
          ...base,
          PUBLIC_ORIGIN: "http://localhost",
          CV_ALLOW_HEURISTIC_STAGING: "1",
        }),
      ).toThrow(/INVALID_CONFIG/);
      const onnx = loadConfig({ ...base, CV_BACKEND: "onnx" });
      expect(onnx.cvBackend).toBe("onnx");
      expect(onnx.allowHeuristicStaging).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
