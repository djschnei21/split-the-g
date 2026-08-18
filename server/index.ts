import cors from "cors";
import express from "express";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import { HttpError, rooms } from "./rooms.ts";
import type { ScoreMeta, WagerUnit } from "../shared/types.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3001);
const isProd = process.env.NODE_ENV === "production";

const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: "256kb" }));

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: true },
  transports: ["websocket", "polling"],
  pingTimeout: 20000,
  pingInterval: 12000,
});

rooms.onChange = (room) => {
  io.to(room.code).emit("room", room);
};

setInterval(() => rooms.prune(), 10 * 60 * 1000);

function lanOrigins(clientPort: number) {
  const nets = os.networkInterfaces();
  const urls: string[] = [];
  for (const addrs of Object.values(nets)) {
    for (const addr of addrs ?? []) {
      if (addr.internal) continue;
      const family = String(addr.family);
      if (family !== "IPv4" && family !== "4") continue;
      urls.push(`http://${addr.address}:${clientPort}`);
    }
  }
  return urls;
}

function param(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function handle(fn: express.RequestHandler): express.RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/info", (_req, res) => {
  const clientPort = isProd ? PORT : Number(process.env.CLIENT_PORT ?? 5173);
  res.json({
    lanOrigins: lanOrigins(clientPort),
    mockPayments: true,
  });
});

app.post(
  "/api/rooms",
  handle((req, res) => {
    const { name } = req.body as { name?: string };
    const result = rooms.create(name ?? "");
    res.json(result);
  }),
);

app.get(
  "/api/rooms/:code",
  handle((req, res) => {
    res.json(rooms.snapshot(param(req.params.code)));
  }),
);

app.post(
  "/api/rooms/:code/join",
  handle((req, res) => {
    const { name, playerId } = req.body as { name?: string; playerId?: string };
    const result = rooms.join(param(req.params.code), name ?? "", playerId);
    res.json(result);
  }),
);

app.post(
  "/api/rooms/:code/wager",
  handle((req, res) => {
    const { playerId, amount, unit } = req.body as {
      playerId?: string;
      amount?: number;
      unit?: WagerUnit;
    };
    res.json(
      rooms.proposeWager(param(req.params.code), playerId ?? "", Number(amount), unit ?? "pints"),
    );
  }),
);

app.post(
  "/api/rooms/:code/agree",
  handle((req, res) => {
    const { playerId } = req.body as { playerId?: string };
    res.json(rooms.agree(param(req.params.code), playerId ?? ""));
  }),
);

app.post(
  "/api/rooms/:code/decline",
  handle((req, res) => {
    const { playerId } = req.body as { playerId?: string };
    res.json(rooms.decline(param(req.params.code), playerId ?? ""));
  }),
);

app.post(
  "/api/rooms/:code/leave",
  handle((req, res) => {
    const { playerId } = req.body as { playerId?: string };
    res.json(rooms.leave(param(req.params.code), playerId ?? ""));
  }),
);

app.post(
  "/api/rooms/:code/score",
  handle(async (req, res) => {
    const { playerId, score, meta } = req.body as {
      playerId?: string;
      score?: number;
      meta?: ScoreMeta;
    };
    res.json(
      await rooms.submitScore(
        param(req.params.code),
        playerId ?? "",
        Number(score),
        meta ?? {
          foamY: 0,
          gY: 0,
          gSource: "glass-estimate",
          confidence: 0,
          notes: [],
        },
      ),
    );
  }),
);

app.post(
  "/api/rooms/:code/call-time",
  handle(async (req, res) => {
    const { playerId } = req.body as { playerId?: string };
    res.json(await rooms.callTime(param(req.params.code), playerId ?? ""));
  }),
);

app.post(
  "/api/rooms/:code/again",
  handle((req, res) => {
    const { playerId } = req.body as { playerId?: string };
    res.json(rooms.again(param(req.params.code), playerId ?? ""));
  }),
);

app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "Something spilled." });
  },
);

io.on("connection", (socket) => {
  socket.on("bind", ({ code, playerId }: { code?: string; playerId?: string }) => {
    if (!code || !playerId) return;
    const upper = code.toUpperCase();
    socket.data.code = upper;
    socket.data.playerId = playerId;
    socket.join(upper);
    try {
      rooms.setConnected(upper, playerId, true);
      socket.emit("room", rooms.snapshot(upper));
    } catch {
      // Room may have expired.
    }
  });

  socket.on("disconnect", () => {
    const { code, playerId } = socket.data as { code?: string; playerId?: string };
    if (code && playerId) {
      setTimeout(() => rooms.setConnected(code, playerId, false), 1500);
    }
  });
});

if (isProd) {
  const dist = path.resolve(__dirname, "../dist");
  app.use(express.static(dist));
  app.get("/{*path}", (req, res, next) => {
    if (req.path.startsWith("/api") || req.path.startsWith("/socket.io")) {
      next();
      return;
    }
    res.sendFile(path.join(dist, "index.html"));
  });
}

httpServer.listen(PORT, "0.0.0.0", () => {
  const shown = lanOrigins(isProd ? PORT : Number(process.env.CLIENT_PORT ?? 5173));
  console.log(`Split the G server on :${PORT}`);
  if (shown.length) console.log(`LAN: ${shown.join(", ")}`);
});

