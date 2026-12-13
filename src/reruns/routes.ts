import path from "node:path";
import express, { Router, type Request, type Response, type NextFunction } from "express";
import { createEngine, type PlayerEvent, type SlotInput } from "./engine.js";
import { createLogoStore, MAX_LOGO_BYTES } from "./logo.js";
import { createRerunStore } from "./store.js";
import { fetchTitle, parseVideoIds } from "./youtube.js";

const PLAYER_EVENTS: PlayerEvent[] = ["playing", "progress", "duration", "ended", "error"];
const MAX_ADD = 500;

/** The player page needs no token (OBS just loads a URL), so make sure only this PC's own pages can drive it. */
function localPlayerOnly(req: Request, res: Response, next: NextFunction): void {
  // A foreign Host header means DNS rebinding; a missing custom header means a cross-site form or image post
  // (browsers won't send one cross-origin without a preflight, which is never granted).
  const local = req.hostname === "localhost" || req.hostname === "127.0.0.1";
  if (!local || (req.method !== "GET" && req.get("x-oneencode-player") !== "1")) {
    res.sendStatus(403);
    return;
  }
  res.set("Cache-Control", "no-store");
  next();
}

function slotInput(body: Record<string, unknown>): SlotInput {
  return {
    kind: body.kind === "live" ? "live" : "rerun",
    startsAt: Number(body.startsAt),
    weekly: body.weekly === true,
    videoId: typeof body.videoId === "string" && body.videoId ? body.videoId : null,
    title: String(body.title ?? "").trim().slice(0, 100),
    minutes: Math.round(Number(body.minutes)),
  };
}

/** Runs a change that may be refused, and says why. */
function attempt(res: Response, change: () => void): void {
  try {
    change();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
}

export function startReruns(dataFile: string | null = path.resolve(process.cwd(), "state/reruns.json"), lookupTitle = fetchTitle) {
  const logo = createLogoStore(path.resolve(process.cwd(), "state"));
  const store = createRerunStore(dataFile);
  const engine = createEngine(store);
  const ticker = setInterval(() => engine.tick(), 1000);
  ticker.unref();

  const player = Router();
  player.use(localPlayerOnly);
  player.get("/state", (_req, res) => {
    res.json({ ...engine.snapshot(), logo: logo.current()?.version ?? null });
  });
  player.get("/logo", (_req, res) => {
    const current = logo.current();
    if (!current) {
      res.sendStatus(404);
      return;
    }
    res.type(current.type).set("X-Content-Type-Options", "nosniff").sendFile(current.file);
  });
  player.post("/event", (req, res) => {
    const { seq, type, value } = (req.body ?? {}) as { seq?: unknown; type?: unknown; value?: unknown };
    if (typeof seq !== "number" || !PLAYER_EVENTS.includes(type as PlayerEvent)) {
      res.sendStatus(400);
      return;
    }
    engine.event(seq, type as PlayerEvent, Math.max(0, Math.floor(Number(value) || 0)));
    res.sendStatus(204);
  });

  /** Titles arrive one at a time after the add returns, so a big paste doesn't hang the page. */
  async function fillTitles(ids: string[]): Promise<void> {
    for (const id of ids) {
      if (store.get(id)?.title !== id) continue;
      const title = await lookupTitle(id);
      if (title !== id && store.get(id)) store.addOrUpdate([{ id, title }]);
    }
  }

  const control = Router();
  control.get("/", (_req, res) => {
    res.json({
      ...engine.status(),
      queue: store.data.queue,
      items: store.data.items,
      overlayEveryMinutes: store.data.overlayEveryMinutes,
      channelName: store.data.channelName,
      channelBug: store.data.channelBug,
      logo: logo.current()?.version ?? null,
    });
  });
  control.post("/add", (req, res) => {
    const ids = parseVideoIds(String(req.body?.text ?? "")).slice(0, MAX_ADD);
    if (!ids.length) {
      res.status(400).json({ error: "No YouTube video links found in that text." });
      return;
    }
    const added = store.addOrUpdate(ids.map((id) => ({ id })));
    void fillTitles(ids);
    res.json({ added, found: ids.length });
  });
  control.post("/settings", (req, res) => {
    const { overlayEveryMinutes, channelName, channelBug } = (req.body ?? {}) as Record<string, unknown>;
    if (overlayEveryMinutes !== undefined) {
      const minutes = Number(overlayEveryMinutes);
      if (!Number.isFinite(minutes) || minutes < 0 || minutes > 240) {
        res.status(400).json({ error: "The info bar interval must be 0 to 240 minutes." });
        return;
      }
      store.data.overlayEveryMinutes = Math.round(minutes);
    }
    if (typeof channelName === "string") store.data.channelName = channelName.trim().slice(0, 40) || "My Channel";
    if (typeof channelBug === "boolean") store.data.channelBug = channelBug;
    store.save();
    res.json({ ok: true });
  });

  control.post("/logo", express.raw({ type: "image/*", limit: MAX_LOGO_BYTES }), (req, res) => {
    attempt(res, () => logo.save(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)));
  });
  control.post("/logo/remove", (_req, res) => attempt(res, () => logo.remove()));

  control.post("/slots", (req, res) => attempt(res, () => engine.addSlot(slotInput(req.body ?? {}))));
  control.post("/slots/:id", (req, res) => attempt(res, () => engine.updateSlot((req.params as { id: string }).id, slotInput(req.body ?? {}))));
  control.post("/slots/:id/remove", (req, res) => attempt(res, () => engine.removeSlot((req.params as { id: string }).id)));
  control.post("/slots/:id/skip", (req, res) =>
    attempt(res, () => engine.skipAiring((req.params as { id: string }).id, Number(req.body?.start))),
  );
  control.post("/live/start", (_req, res) => attempt(res, () => engine.goLive()));
  control.post("/live/end", (_req, res) => attempt(res, () => engine.endLive()));

  const actions = { skip: engine.skip, pause: engine.pause, resume: engine.resume, reshuffle: engine.reshuffle };
  for (const [name, action] of Object.entries(actions)) {
    control.post(`/${name}`, (_req, res) => {
      action();
      res.json({ ok: true });
    });
  }

  const itemActions: Record<string, (id: string) => void> = {
    play: (id) => void engine.playNow(id),
    queue: engine.enqueue,
    unqueue: engine.dequeue,
    flag: (id) => {
      store.flag(id, "flagged by you");
      engine.removed(id);
    },
    unflag: (id) => store.unflag(id),
    remove: (id) => {
      store.remove(id);
      engine.removed(id);
    },
  };
  for (const [name, action] of Object.entries(itemActions)) {
    control.post(`/items/:id/${name}`, (req, res) => {
      const { id } = req.params as { id: string };
      if (!store.get(id)) {
        res.status(404).json({ error: "That video isn't in the library." });
        return;
      }
      if (name === "play" && store.data.hold) {
        res.status(409).json({ error: "A live show has the channel. Go back to reruns first." });
        return;
      }
      action(id);
      res.json({ ok: true });
    });
  }

  return { store, engine, player, control, close: () => clearInterval(ticker) };
}

export type Reruns = ReturnType<typeof startReruns>;
