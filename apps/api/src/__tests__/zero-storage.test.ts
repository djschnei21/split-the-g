import { readFileSync, readdirSync, existsSync } from "node:fs";
import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { boot, call, create, joinRoom, makeJpeg, snap, token, type Lab } from "./harness.js";

const labs: Lab[] = [];
afterEach(async () => {
  await Promise.all(labs.splice(0).map((lab) => lab.close()));
});

const MARKER = "STGUNIQUEabc123";

function guardWrites(dir: string, dbPath: string): () => void {
  const allowed = new Set([dbPath, `${dbPath}-wal`, `${dbPath}-shm`]);
  const note = (target: unknown) => {
    const path = typeof target === "string" ? target : "";
    if (path.startsWith(dir) && !allowed.has(path)) throw new Error(`blocked write ${path}`);
  };
  const originals = {
    writeFileSync: fs.writeFileSync,
    writeFile: fs.writeFile,
    appendFileSync: fs.appendFileSync,
    appendFile: fs.appendFile,
    createWriteStream: fs.createWriteStream,
  };
  fs.writeFileSync = ((...args: Parameters<typeof fs.writeFileSync>) => {
    note(args[0]);
    return originals.writeFileSync(...args);
  }) as typeof fs.writeFileSync;
  fs.writeFile = ((...args: Parameters<typeof fs.writeFile>) => {
    note(args[0]);
    return originals.writeFile(...args);
  }) as typeof fs.writeFile;
  fs.appendFileSync = ((...args: Parameters<typeof fs.appendFileSync>) => {
    note(args[0]);
    return originals.appendFileSync(...args);
  }) as typeof fs.appendFileSync;
  fs.appendFile = ((...args: Parameters<typeof fs.appendFile>) => {
    note(args[0]);
    return originals.appendFile(...args);
  }) as typeof fs.appendFile;
  fs.createWriteStream = ((...args: Parameters<typeof fs.createWriteStream>) => {
    note(args[0]);
    return originals.createWriteStream(...args);
  }) as typeof fs.createWriteStream;
  return () => {
    fs.writeFileSync = originals.writeFileSync;
    fs.writeFile = originals.writeFile;
    fs.appendFileSync = originals.appendFileSync;
    fs.appendFile = originals.appendFile;
    fs.createWriteStream = originals.createWriteStream;
  };
}

function containsMarker(bytes: Buffer): boolean {
  const encoded = Buffer.from(MARKER).toString("base64");
  const text = bytes.toString("latin1");
  return text.includes(MARKER) || text.includes(encoded);
}

describe("zero storage", () => {
  it("forgets a jpeg after the snap is scored", async () => {
    const lab = await boot({ ys: [0.48, 0.48] });
    labs.push(lab);
    const restore = guardWrites(lab.dir, lab.dbPath);
    try {
      const hostToken = token();
      const created = await create(lab.app, hostToken);
      expect(created.response.statusCode).toBe(201);
      const code = created.room.room.code;
      const guest = await joinRoom(lab.app, code, "Bea");
      expect(guest.response.statusCode).toBe(201);
      const started = await call(lab.app, "POST", `/api/rooms/${code}/rounds`, {
        token: hostToken,
        body: { expectedVersion: guest.room.room.version },
      });
      expect(started.statusCode).toBe(200);
      const roundId = (started.json() as { room: { round: { id: string } } }).room.round.id;
      const jpeg = makeJpeg(MARKER);
      const before = await snap(lab.app, `/api/rooms/${code}/rounds/${roundId}/before-snap`, hostToken, jpeg);
      expect(before.statusCode).toBe(200);
      expect(before.body.includes(MARKER)).toBe(false);
      const multipart = await lab.app.inject({
        method: "POST",
        url: `/api/rooms/${code}/rounds/${roundId}/before-snap`,
        headers: {
          "content-type": "multipart/form-data; boundary=snap",
          "x-session-token": hostToken,
          "idempotency-key": "00000000-0000-4000-8000-000000000099",
        },
        payload: `--snap\r\nContent-Disposition: form-data; name="file"; filename="pint.jpg"\r\nContent-Type: image/jpeg\r\n\r\n${MARKER}\r\n--snap--\r\n`,
      });
      expect(multipart.statusCode).toBe(415);
      expect(multipart.body.includes(MARKER)).toBe(false);
    } finally {
      restore();
    }
    const files = readdirSync(lab.dir);
    for (const name of files) {
      const full = `${lab.dir}/${name}`;
      if (!existsSync(full)) continue;
      expect(containsMarker(readFileSync(full))).toBe(false);
    }
    expect(lab.lines.join("\n").includes(MARKER)).toBe(false);
    expect(containsMarker(readFileSync(lab.dbPath))).toBe(false);
  });
});
