import cors from "cors";
import express from "express";
import { createServer } from "node:http";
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
  res.json({
    mockPayments: true,
    publicJoin: true,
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
    const { name, token } = req.body as { name?: string; token?: string };
    const result = rooms.join(param(req.params.code), name ?? "", token);
    res.json(result);
  }),
);

app.post(
  "/api/rooms/:code/wager",
  handle((req, res) => {
    const { token, amount, unit } = req.body as {
      token?: string;
      amount?: number;
      unit?: WagerUnit;
    };
    res.json(
      rooms.proposeWager(param(req.params.code), token ?? "", Number(amount), unit ?? "pints"),
    );
  }),
);

app.post(
  "/api/rooms/:code/agree",
  handle((req, res) => {
    const { token } = req.body as { token?: string };
    res.json(rooms.agree(param(req.params.code), token ?? ""));
  }),
);

app.post(
  "/api/rooms/:code/decline",
  handle((req, res) => {
    const { token } = req.body as { token?: string };
    res.json(rooms.decline(param(req.params.code), token ?? ""));
  }),
);

app.post(
  "/api/rooms/:code/leave",
  handle((req, res) => {
    const { token } = req.body as { token?: string };
    res.json(rooms.leave(param(req.params.code), token ?? ""));
  }),
);

app.post(
  "/api/rooms/:code/score",
  handle(async (req, res) => {
    const { token, score, meta } = req.body as {
      token?: string;
      score?: number;
      meta?: ScoreMeta;
    };
    res.json(
      await rooms.submitScore(
        param(req.params.code),
        token ?? "",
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
    const { token } = req.body as { token?: string };
    res.json(await rooms.callTime(param(req.params.code), token ?? ""));
  }),
);

app.post(
  "/api/rooms/:code/again",
  handle((req, res) => {
    const { token } = req.body as { token?: string };
    res.json(rooms.again(param(req.params.code), token ?? ""));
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
  socket.on("bind", ({ code, token }: { code?: string; token?: string }) => {
    if (!code || !token) return;
    const upper = code.toUpperCase();
    socket.data.code = upper;
    socket.data.token = token;
    socket.join(upper);
    try {
      rooms.setConnected(upper, token, true);
      socket.emit("room", rooms.snapshot(upper));
    } catch {
      // Room may have expired.
    }
  });

  socket.on("disconnect", () => {
    const { code, token } = socket.data as { code?: string; token?: string };
    if (code && token) {
      setTimeout(() => rooms.setConnected(code, token, false), 1500);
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
  console.log(`Split the G server on :${PORT}`);
});

