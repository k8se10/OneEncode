import express from "express";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { WebSocketServer, type WebSocket } from "ws";
import type { RunningPipeline } from "../pipeline.js";
import { loadOrCreateUiToken, requireUiToken, isValidUiTokenQuery } from "./auth.js";
import { createApiRouter } from "./api.js";
import { createConfigApiRouter } from "./configApi.js";
import { LiveStateTracker } from "./liveState.js";
import { startReruns } from "../reruns/routes.js";
import { resourcePath } from "../paths.js";

const WEB_DIST_DIR = resourcePath("web/dist");

export interface UiServerHandle {
  port: number;
  token: string;
  close(): void;
}

/**
 * Starts the local dashboard: REST API + WebSocket live-stats push + static
 * frontend, all in the same process as the pipeline supervisor (per
 * CLAUDE.md architecture decision #8). Bound to 127.0.0.1 ONLY — this
 * server can control encode processes and (once built) touch destination
 * secrets, so it must never be reachable from the LAN, let alone the
 * internet.
 */
export function startUiServer(
  pipeline: RunningPipeline,
  options: { port?: number; usingDefaultConfig?: boolean; onListening?: () => void; onListenError?: (message: string) => void } = {},
): UiServerHandle {
  const port = options.port ?? 4771;
  const token = loadOrCreateUiToken();
  const sockets = new Set<WebSocket>();
  const liveState = new LiveStateTracker((legId, stats) => {
    const payload = JSON.stringify({ type: "stats", legId, stats });
    for (const ws of sockets) {
      if (ws.readyState === ws.OPEN) ws.send(payload);
    }
  });
  liveState.start();

  const reruns = startReruns();
  reruns.whenStreamEnds(() => void pipeline.disarm().catch((err: Error) => console.error(`[oneencode] couldn't stop the platforms: ${err.message}`)));

  const app = express();
  app.use(express.json());

  // The page OBS loads for the rerun channel. No token: see reruns/routes.ts.
  app.use("/player-api", reruns.player);
  app.get("/player", (_req, res) => res.sendFile(path.join(WEB_DIST_DIR, "player.html")));

  app.use("/api", requireUiToken(token), createApiRouter(pipeline, liveState, { usingDefaultConfig: options.usingDefaultConfig }));
  app.use("/api/config", requireUiToken(token), createConfigApiRouter());
  app.use("/api/reruns", requireUiToken(token), reruns.control);

  if (fs.existsSync(WEB_DIST_DIR)) {
    app.use(express.static(WEB_DIST_DIR));
    // Express 5 (path-to-regexp v7+) requires a named wildcard — bare "*" throws at startup.
    app.get("/*splat", (_req, res) => res.sendFile(path.join(WEB_DIST_DIR, "index.html")));
  } else {
    app.get("/", (_req, res) => {
      res.type("text/plain").send("OneEncode dashboard: frontend not built yet. Run `npm run web:build` in web/.");
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws, req) => {
    const url = new URL(req.url ?? "", "http://localhost");
    if (!isValidUiTokenQuery(token, url.searchParams.get("token") ?? undefined)) {
      ws.close(4401, "unauthorized");
      return;
    }
    sockets.add(ws);
    ws.on("close", () => sockets.delete(ws));
  });

  const onListenError = (err: NodeJS.ErrnoException) => {
    const message =
      err.code === "EADDRINUSE"
        ? `Port ${port} is already in use — OneEncode is probably already running.`
        : `The dashboard could not start: ${err.message}`;
    options.onListenError?.(message);
  };
  server.on("error", onListenError);
  // ws re-emits the HTTP server's errors; without a listener that alone is fatal.
  wss.on("error", () => {});

  server.listen(port, "127.0.0.1", () => {
    console.log(`[oneencode-ui] dashboard listening on http://127.0.0.1:${port} (token required — see state/ui-token.txt)`);
    options.onListening?.();
  });

  return {
    port,
    token,
    close: () => {
      liveState.stop();
      reruns.close();
      for (const ws of sockets) ws.close();
      wss.close();
      server.close();
    },
  };
}
